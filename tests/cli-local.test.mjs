import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { discover } from '../electron/provider.cjs'
import { start as codex } from '../electron/providers/codex.cjs'
import { start as claude } from '../electron/providers/claude.cjs'
import { start as opencode } from '../electron/providers/opencode.cjs'

/**
 * Opt-in. Runs the installed CLIs with a disposable home against a model that lives in this file,
 * to check that a session goes on under another access and model. No account and no provider.
 */
const options = { skip: process.env.HWORK_TEST_CLI_LOCAL !== '1', timeout: 120000 }
const events = (res, list) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const e of list) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
  res.end()
}
const answers = {
  responses(res, body, text) {
    const item = {
      type: 'message',
      id: 'm' + text,
      role: 'assistant',
      status: 'completed',
      content: [{ type: 'output_text', text, annotations: [] }]
    }
    const response = {
      id: 'r' + text,
      object: 'response',
      model: body.model,
      status: 'completed',
      output: [item],
      usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 }
    }
    events(res, [
      { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response }
    ])
  },
  messages(res, body, text) {
    const message = {
      id: 'msg_' + text,
      type: 'message',
      role: 'assistant',
      model: body.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 1 }
    }
    if (!body.stream)
      return res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ ...message, content: [{ type: 'text', text }], stop_reason: 'end_turn' }))
    events(res, [
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
      { type: 'message_stop' }
    ])
  },
  completions(res, body, text) {
    const base = { id: 'c', object: 'chat.completion.chunk', model: body.model }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const chunk of [
      { ...base, choices: [{ index: 0, delta: { role: 'assistant', content: text } }] },
      { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }
    ])
      res.write('data: ' + JSON.stringify(chunk) + '\n\n')
    res.end('data: [DONE]\n\n')
  }
}

async function setup(t, index, start) {
  const exe = discover(index)
  assert.ok(exe, 'Install the CLI first.')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-cli-local-'))
  const home = path.join(root, 'home')
  const folder = path.join(root, 'project')
  fs.mkdirSync(home)
  fs.mkdirSync(folder)
  const bodies = []
  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const kind = /\/(responses|messages|completions)(\?|$)/.exec(req.url)?.[1]
    if (req.method !== 'POST' || !kind) return res.writeHead(404).end()
    const body = JSON.parse(raw)
    bodies.push(body)
    answers[kind](res, body, 'ANSWER-' + bodies.length)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const env = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    CODEX_HOME: home,
    CLAUDE_CONFIG_DIR: home,
    XDG_CONFIG_HOME: path.join(home, 'config'),
    XDG_DATA_HOME: path.join(home, 'data'),
    XDG_STATE_HOME: path.join(home, 'state'),
    XDG_CACHE_HOME: path.join(home, 'cache'),
    TEMP: root,
    TMP: root,
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    ANTHROPIC_BASE_URL: url,
    ANTHROPIC_API_KEY: 'synthetic',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    HTTPS_PROXY: 'http://127.0.0.1:1',
    HTTP_PROXY: 'http://127.0.0.1:1',
    NO_PROXY: '127.0.0.1'
  }
  fs.writeFileSync(
    path.join(home, 'config.toml'),
    `model_provider="loopback"\ncheck_for_update_on_startup=false\n[windows]\nsandbox="unelevated"\n[analytics]\nenabled=false\n[model_providers.loopback]\nname="Loopback"\nwire_api="responses"\nbase_url="${url}/v1"\nrequest_max_retries=0\nstream_max_retries=0\n`
  )
  fs.writeFileSync(
    path.join(folder, 'opencode.json'),
    JSON.stringify({
      autoupdate: false,
      share: 'disabled',
      model: 'loop/one',
      small_model: 'loop/one',
      provider: {
        loop: {
          npm: '@ai-sdk/openai-compatible',
          name: 'Loop',
          options: { baseURL: url + '/v1', apiKey: 'synthetic' },
          models: { one: { name: 'One' }, two: { name: 'Two' } }
        }
      }
    })
  )
  const children = []
  t.after(async () => {
    // Windows keeps the folder of a process that has not ended yet.
    await Promise.all(
      children.map((x) => x.exitCode === null && x.signalCode === null && once(x, 'exit'))
    )
    server.closeAllConnections()
    server.close()
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })
  let session
  /** One process per turn, as after a change of access or model. */
  return async function turn(access, model, prompt) {
    const from = bodies.length
    const result = await new Promise((resolve, reject) => {
      const driver = start(
        {
          index,
          exe,
          folder,
          access,
          model,
          resume: session,
          instructions: 'HWORK-RULES',
          launch: (command, args, o) => {
            const own = Object.entries(o.env).filter(([key]) =>
              /^OPENCODE_(PERMISSION|CONFIG_CONTENT)$/.test(key)
            )
            const child = spawn(command, args, { ...o, env: { ...env, ...Object.fromEntries(own) } })
            children.push(child)
            return child
          }
        },
        (e) => {
          if (e.event === 'session') {
            if (session) assert.equal(e.id, session)
            session = e.id
          }
          if (e.event === 'complete') {
            driver.close()
            resolve(e)
          }
        }
      )
      Promise.resolve(driver.send({ prompt })).catch(reject)
    })
    assert.equal(result.step, 'Done', result.error)
    // A CLI can also ask for a title. The turn is the request that offers tools.
    const body = bodies.slice(from).findLast((x) => x.tools?.length)
    const text = JSON.stringify([body.system, body.messages ?? body.input])
    // OpenCode has no tool server here, so each of its processes gets them with a message.
    if (index !== 2) assert.equal(text.split('HWORK-RULES').length, 2, 'told once')
    else assert.match(text, /HWORK-RULES/)
    return {
      model: body.model,
      tools: body.tools.map((x) => x.name ?? x.function?.name),
      text
    }
  }
}

test('Codex goes on with a thread under another access and model', options, async (t) => {
  const turn = await setup(t, 0, codex)
  const sandbox = ({ text }) => [...text.matchAll(/sandbox_mode` is `([a-z-]+)/g)].at(-1)[1]
  const plan = await turn('plan', 'gpt-5', 'FIRST')
  assert.equal(sandbox(plan), 'read-only')
  assert.match(plan.text, /Access for this turn is Plan/)
  const edits = await turn('edits', 'gpt-5.1', 'SECOND')
  assert.equal(edits.model, 'gpt-5.1')
  assert.match(edits.text, /FIRST[^]*ANSWER-1[^]*SECOND/)
  assert.equal(sandbox(edits), 'workspace-write')
  assert.match(edits.text, /Access for this turn is Auto edit/)
  const back = await turn('plan', 'gpt-5', 'THIRD')
  assert.equal(sandbox(back), 'read-only')
  assert.ok(back.text.lastIndexOf('turn is Plan') > back.text.lastIndexOf('turn is Auto edit'))
})

test('Claude goes on with a session under another access and model', options, async (t) => {
  const turn = await setup(t, 1, claude)
  await turn('plan', 'claude-sonnet-5-6', 'FIRST')
  const edits = await turn('edits', 'claude-opus-5-6', 'SECOND')
  assert.equal(edits.model, 'claude-opus-5-6')
  assert.match(edits.text, /FIRST[^]*ANSWER-\d[^]*SECOND/)
  const back = await turn('plan', 'claude-sonnet-5-6', 'THIRD')
  assert.equal(back.model, 'claude-sonnet-5-6')
  assert.match(back.text, /SECOND[^]*THIRD/)
  assert.match(back.text.slice(back.text.lastIndexOf('SECOND')), /plan mode/i)
})

test('OpenCode goes on with a session under another access and model', options, async (t) => {
  const turn = await setup(t, 2, opencode)
  const plan = await turn('plan', 'loop/one', 'FIRST')
  assert.ok(!plan.tools.includes('edit'))
  const edits = await turn('edits', 'loop/two', 'SECOND')
  assert.equal(edits.model, 'two')
  assert.ok(edits.tools.includes('edit'))
  assert.match(edits.text, /FIRST[^]*ANSWER-\d[^]*SECOND/)
  const back = await turn('plan', 'loop/one', 'THIRD')
  assert.equal(back.model, 'one')
  assert.ok(!back.tools.includes('edit'))
})
