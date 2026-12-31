import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { cases } from '../evals/cases.mjs'

const here = path.resolve(import.meta.dirname, '..')
/** Everything else a model wants to run in a sample is declined. */
const harmless =
  /^(?:cd [^&|;<>]+ && )?(?:npm (?:run )?test|node --test|git (?:status|diff|log)|ls|dir|cat|type|pwd)\b[^&|;<>`$]*(?: 2>&1)?$/i
/** For providers that report no price. Meant to be too high, so that the budget holds. */
const dearest = 5 / 1e6

/** Runs one sample with the code of `arm`, in a profile and a repository of its own. */
export async function sample(
  name,
  { arm = here, provider = 1, model = '', effort = '', host = {} } = {}
) {
  const test = cases[name]
  const load = createRequire(path.join(arm, 'package.json'))
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-eval-'))
  const folder = path.join(root, 'sample')
  for (const [file, text] of Object.entries(test.files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true })
    fs.writeFileSync(path.join(folder, file), text)
  }
  const git = (...args) =>
    execFileSync('git', args, { cwd: folder, stdio: 'ignore', windowsHide: true })
  git('init', '-q')
  git('add', '.')
  git('-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', 'commit', '-q', '-m', 'Sample')

  let workspace
  const agent = load('./electron/agent/index.cjs').createAgentTools({
    root,
    servers: async () => [],
    databases: async () => [],
    ask: () => 'deny',
    orchestrator: () => workspace.orchestrator,
    captures: () => workspace.captures?.() ?? 'off'
  })
  const server = http.createServer(agent.handle).listen(0, '127.0.0.1')
  await once(server, 'listening')
  agent.setOrigin('http://127.0.0.1:' + server.address().port)
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }
  const site = test.serve
    ? http.createServer((req, res) => {
        const file = path.join(folder, path.basename(req.url === '/' ? 'index.html' : req.url))
        if (!fs.existsSync(file)) return res.writeHead(404).end()
        res.writeHead(200, { 'Content-Type': types[path.extname(file)], 'Cache-Control': 'no-store' })
        res.end(fs.readFileSync(file))
      })
    : null
  if (site) await once(site.listen(0, '127.0.0.1'), 'listening')
  const url = 'http://127.0.0.1:' + site?.address().port + '/'
  let changed = () => {}
  workspace = load('./electron/workspace.cjs').createWorkspace(root, {
    agent,
    agentEndpoint: agent.endpoint,
    title: async () => '',
    ...host,
    push(event) {
      if (event.event === 'request') {
        const { id: request, thread: id, options, command = '' } = event.request
        // A command that is not on the list is declined, and so is every question.
        const allow =
          harmless.test(command) && options.find((x) => x.id !== 'deny' && x.tone === 'primary')
        setImmediate(() =>
          workspace
            .invoke('respond', { id, request, option: allow ? allow.id : 'deny' })
            .catch((error) => console.error(error.message))
        )
      }
      changed()
    }
  })
  try {
    workspace.registerProject(folder)
    if (test.captures) await workspace.invoke('captures', { value: test.captures })
    const id = await workspace.invoke('new', { folder: fs.realpathSync(folder) })
    for (const turn of test.turns) {
      const index = turn.provider ?? provider
      await workspace.invoke('configure', {
        id,
        provider: index,
        access: turn.access,
        ...(index === provider ? { model, effort } : { model: '', effort: '' })
      })
      await workspace.invoke('send', { id, prompt: turn.prompt.replace('{url}', url) })
      const deadline = Date.now() + 240000
      while (!(await workspace.invoke('load', { id })).history.at(-1).finished) {
        if (Date.now() > deadline) {
          await workspace.invoke('stop', { id })
          throw Error('The turn took too long.')
        }
        await new Promise((resolve) => {
          changed = resolve
          setTimeout(resolve, 100)
        })
      }
    }
    const { history } = await workspace.invoke('load', { id })
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(path.join(root, 'workspace.sqlite'), { readOnly: true })
    const costs = db.prepare('SELECT turn,cost FROM usage_details').all()
    db.close()
    const cost = history.reduce(
      (sum, x) => sum + (costs.find((c) => c.turn === x.id)?.cost ?? x.tokens * dearest),
      0
    )
    const failed = history.find((x) => x.step !== 'Done')
    const why = failed
      ? 'the provider failed: ' + (failed.error || failed.step)
      : (await test.grade({ folder, replies: history })) || ''
    return {
      case: name,
      control: !!test.control,
      pass: !why,
      why,
      cost,
      replies: history.map((x) => x.text)
    }
  } finally {
    workspace.close()
    agent.close()
    server.closeAllConnections()
    server.close()
    site?.closeAllConnections()
    site?.close()
    await fs.promises
      .rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
      .catch(() => console.error('Left behind: ' + root))
  }
}

/** Goes through the samples and stops before one that could go over the budget. */
export async function evaluate({ names, samples = 1, budget, run, report = () => {} }) {
  const results = []
  let spent = 0,
    dear = 0
  for (let n = 0; n < samples; n++)
    for (const name of names) {
      if (spent + dear > budget) return { results, spent, stopped: true }
      // What a broken sample spent is unknown, so it counts as the dearest one.
      const result = await run(name).catch((error) => ({
        case: name,
        pass: false,
        why: 'error: ' + error.message,
        cost: dear || 0.25
      }))
      spent += result.cost
      dear = Math.max(dear, result.cost)
      results.push(result)
      report(result, spent)
    }
  return { results, spent, stopped: false }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      spend: { type: 'boolean', default: false },
      case: { type: 'string', multiple: true },
      samples: { type: 'string', default: '1' },
      budget: { type: 'string', default: '1' },
      arm: { type: 'string', default: here },
      provider: { type: 'string', default: '1' },
      model: { type: 'string', default: '' },
      effort: { type: 'string', default: '' },
      out: { type: 'string' }
    }
  })
  const names = values.case ?? Object.keys(cases)
  const unknown = names.find((name) => !Object.hasOwn(cases, name))
  if (unknown) throw Error('Unknown case: ' + unknown)
  if (!values.spend) {
    console.log(names.map((x) => x + (cases[x].control ? ' (control)' : '')).join('\n'))
    console.log(
      '\nThis uses the signed-in CLIs of this computer and their quota. Add --spend to run it.'
    )
    process.exit(0)
  }
  // The connectors of the account are not part of what is measured.
  process.env.ENABLE_CLAUDEAI_MCP_SERVERS = 'false'
  const options = { ...values, arm: path.resolve(values.arm), provider: Number(values.provider) }
  const { results, spent, stopped } = await evaluate({
    names,
    samples: Number(values.samples),
    budget: Number(values.budget),
    run: (name) => sample(name, options),
    report: (x, total) =>
      console.log(
        `${x.pass ? 'pass' : 'FAIL'}  ${x.case}  $${x.cost.toFixed(3)} of $${total.toFixed(3)}  ${x.why}`
      )
  })
  if (stopped) console.log('Stopped at the budget.')
  console.log(
    `${results.filter((x) => x.pass).length} of ${results.length} passed, about $${spent.toFixed(2)}.`
  )
  if (values.out) {
    fs.mkdirSync(path.dirname(path.resolve(values.out)), { recursive: true })
    fs.writeFileSync(values.out, JSON.stringify({ ...options, results }, null, 2))
  }
  process.exit(0)
}
