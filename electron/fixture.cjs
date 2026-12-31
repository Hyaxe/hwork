const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const demo = require('./providers/demo.cjs')
const chart =
  '\n\n```hwork-chart\n{"type":"bar","title":"Failed deliveries","subtitle":"Requests per minute","labels":["14:01","14:02","14:03","14:04","14:05","14:06","14:07","14:08"],"values":[1,2,4,6,5,3,2,1]}\n```'
/** Goes through the real tool server, so the demo exercises the same path as a CLI. */
async function delegateSamples(o) {
  const samples = [
    {
      title: 'Check the retry boundary',
      task: 'Update the retry limit and check the boundary case.',
      provider: 'claude'
    },
    {
      title: 'Scan delayed jobs',
      task: 'Search the queue handler for jobs that never leave the delayed state.',
      provider: 'opencode'
    },
    {
      title: 'Run the smoke tests',
      task: 'Ask for approval before running the smoke tests.',
      provider: 'codex',
      effort: 'high'
    }
  ]
  for (const [id, args] of samples.entries()) {
    const response = await fetch(o.endpoint.url, {
      method: 'POST',
      headers: { ...o.endpoint.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'delegate_task', arguments: args }
      })
    })
    const { result } = await response.json()
    if (result.isError) throw Error(result.content[0].text)
  }
  return samples.length
}
/** Looks at the simulated desktop, types in it or clicks on its first icon. */
function desktopSample(o, topic, call) {
  const text = /^(?:type|write)\s+(.+)$/i.exec(topic)?.[1]
  const [name, args] = text
    ? ['desktop_type', { text }]
    : /\bclick\b/i.test(topic)
      ? ['desktop_click', { x: 50, y: 46, target: 'Reports icon' }]
      : ['desktop_screenshot', { save: true }]
  return {
    name,
    input: { resource: o.server, ...args },
    async result() {
      if (name === 'desktop_click') {
        const seen = await call('desktop_screenshot')
        if (seen.isError) return seen
      }
      return call(name, args)
    },
    say: (output, isError) =>
      isError
        ? output
        : 'This is what the desktop shows.' +
          (/!\[[^\]]*\]\([^)\n]+\)/.exec(output)?.[0].replace(/^/, '\n\n') ?? ' The step is done.')
  }
}
/** Takes a real picture of a page that runs on this computer. */
function pageSample(o, url, signal) {
  return {
    name: 'capture_page',
    input: { url },
    result: () => callTool(o, signal, 'capture_page', { url }),
    say: (output, isError) =>
      isError ? output : 'This is the page.\n\n' + /!\[Page\]\(<.+>\)/.exec(output)[0]
  }
}
async function callTool(o, signal, name, args) {
  const response = await fetch(o.endpoint.url, {
    method: 'POST',
    signal,
    headers: { ...o.endpoint.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: randomUUID(),
      method: 'tools/call',
      params: { name, arguments: args }
    })
  })
  return (await response.json()).result
}
/** A chat beside a server types through the real tools too, with the approvals they ask for. */
async function serverSample(o, topic, signal) {
  const call = (name, args) => callTool(o, signal, name, { resource: o.server, ...args })
  const listed = (await call('list_resources', { resource: undefined })).content[0].text
  const resources = JSON.parse(listed.slice(listed.indexOf('\n')))
  if (resources.find((row) => row.id === o.server)?.protocol === 'rdp')
    return desktopSample(o, topic, call)
  const typed = /^(?:run|type|execute)\s+`?([^`]+)`?$/i.exec(topic)?.[1]
  const command =
    typed ??
    (/disk|space/i.test(topic)
      ? 'df -h'
      : /log|error|warn/i.test(topic)
        ? 'tail -n 10 /var/log/api.log'
        : /process|memory|cpu/i.test(topic)
          ? 'top'
          : 'uptime')
  const read = /\b(?:read|screen|see)\b/i.test(topic) && !typed
  const name = read ? 'terminal_read' : 'terminal_run'
  const args = read ? {} : { command, wait: 3 }
  return { name, input: { resource: o.server, ...args }, result: () => call(name, args) }
}
function start(o, sink) {
  const session = o.resume || (o.index === 2 ? 'ses_' : '') + randomUUID()
  const halt = new AbortController()
  let timer,
    stop = false,
    answer,
    wake
  const item = (kind, fields, status = 'done', id = kind) =>
    sink({ event: 'item', item: { id, kind, status, ...fields } })
  const ask = (request) =>
    new Promise((resolve) => {
      answer = resolve
      sink({ event: 'request', request })
    })
  async function send({ prompt, instant }) {
    sink({ event: 'session', id: session })
    const quick = instant || o.instant || prompt === 'Synthetic test'
    const pause = (ms = 90) =>
      quick
        ? Promise.resolve()
        : new Promise((resolve) => {
            wake = resolve
            timer = setTimeout(resolve, ms)
          })
    const stream = async (kind, text, id = kind) => {
      item(kind, { text: '' }, 'running', id)
      for (const part of text.match(/[^]{1,12}/g) || []) {
        if (stop) return
        sink({ event: 'delta', item: id, text: part })
        await pause()
      }
      item(kind, { text }, 'done', id)
    }
    const topic = prompt.split('\n').at(-1).slice(0, 90)
    if (o.helper) {
      await stream('text', demo.learn(o.helper, prompt))
      return stop || sink({ event: 'complete' })
    }
    const page = /^look at (http\S+)$/i.exec(topic)?.[1]
    if ((o.server || page) && o.endpoint) {
      const { name, input, result, say } = page
        ? pageSample(o, page, halt.signal)
        : await serverSample(o, topic, halt.signal)
      const fields = { server: 'hwork', name, input }
      item('tool', { ...fields, output: '' }, 'running', 'typed')
      const { isError, content } = await result()
      if (stop) return
      const output = content[0].text
      item('tool', { ...fields, output }, isError ? 'failed' : 'done', 'typed')
      await stream(
        'text',
        say
          ? say(output, isError)
          : isError
            ? 'I did not run it. You can type it yourself:\n\n```sh\n' + (input.command ?? '') + '\n```'
            : /still running/.test(output)
              ? 'It is still running in the terminal. Press Ctrl+C there to stop it.'
              : 'That is what the server reports. Nothing needs attention.'
      )
      return stop || sink({ event: 'complete' })
    }
    const plan = (status) =>
      item(
        'plan',
        {
          steps: ['Inspect the current behavior', 'Update the implementation', 'Run focused tests'].map(
            (text, i) => ({ text, status: i < status ? 'done' : i === status ? 'running' : 'pending' })
          )
        },
        status === 3 ? 'done' : 'running'
      )
    plan(0)
    await stream(
      'reasoning',
      'I’ll trace the input through the handler and check the boundary case before changing it.'
    )
    if (stop) return
    item(
      'tool',
      {
        server: 'workspace',
        name: 'search',
        input: { pattern: 'deliver|retries' },
        output: 'src/retry.ts:3\nsrc/retry.test.ts:5'
      },
      'done',
      'search-files'
    )
    item(
      'tool',
      {
        server: 'workspace',
        name: 'read_file',
        input: { path: 'src/retry.ts' },
        output: 'export const retries = 1'
      },
      'done',
      'read-file'
    )
    item(
      'command',
      {
        command: 'git status --short',
        cwd: o.folder,
        output: ' M src/retry.ts\n M src/retry.test.ts',
        exitCode: 0
      },
      'done',
      'status'
    )
    if (prompt !== 'Synthetic test')
      await stream(
        'text',
        'The delivery client retries once and drops the last error. I’ll check how that affects the caller before running the suite.',
        'progress'
      )
    if (stop) return
    if (/search/i.test(topic)) item('search', { query: 'retry policy' })
    if (/file link/i.test(topic)) {
      const at = path.join(o.folder, 'src', 'retry.ts')
      await stream(
        'text',
        `The limit is in [the handler](${at}:3), next to [its test](<${at.replace('retry.ts', 'retry.test.ts').replaceAll('\\', '/')}:2>). [Outside](C:/Windows/win.ini) is not part of it.`,
        'links'
      )
    }
    if (/subagent|delegate/i.test(topic) && o.orchestrate && o.endpoint) {
      const count = await delegateSamples(o)
      await stream(
        'text',
        'I started ' + count + ' subagents on other models. I’ll continue when their reports arrive.'
      )
      return stop || sink({ event: 'complete' })
    }
    if (/agent|review/i.test(topic))
      item('subagent', {
        title: 'Regression review',
        text: 'Checked the retry boundary and the empty input case.'
      })
    const data = /resource|database|query|sql|chart|traffic|orders|deliveries/i.test(topic)
    const sql =
      "SELECT carrier, count(*) AS delayed FROM deliveries WHERE status = 'delayed' GROUP BY carrier ORDER BY delayed DESC"
    if (data)
      item('tool', {
        server: 'hwork',
        name: 'db_query',
        input: { sql },
        output: 'Grouped delayed deliveries by carrier.',
        resource: { kind: 'databases', id: 'demo', name: 'Orbit Commerce' }
      })
    const command = 'npm test -- --runInBand'
    if (/approval|approve|permission/i.test(topic)) {
      const value = await ask({
        id: 'allow',
        kind: 'approval',
        title: 'Run the test suite?',
        detail: /long/i.test(topic)
          ? JSON.stringify({
              command: 'cat > notes.txt <<EOF\n' + 'A line of the file.\n'.repeat(80) + 'EOF',
              description: 'Write the notes file',
              timeout: 60000
            })
          : 'Run the project test script in this workspace.',
        command: /long/i.test(topic) ? undefined : command,
        options: [
          { id: 'once', label: 'Allow once', tone: 'primary' },
          { id: 'deny', label: 'Deny', tone: 'danger' }
        ]
      })
      if (stop) return
      if (value?.option !== 'once') {
        item('command', { command, cwd: o.folder, output: '', exitCode: null }, 'declined')
        return sink({ event: 'complete', step: 'Stopped' })
      }
    }
    let choice = ''
    if (/question|ask me|choose/i.test(topic)) {
      const value = await ask({
        id: 'pick',
        kind: 'question',
        title: 'Choose a rollout strategy',
        detail: 'Which environments should receive the change?',
        options: [],
        questions: [
          {
            id: 'env',
            header: 'Environment',
            text: 'Where should the rollout start?',
            multi: false,
            options: [
              { label: 'Staging (Recommended)', detail: 'Validate with test traffic' },
              { label: 'Canary', detail: 'Start with one worker' }
            ]
          }
        ]
      })
      choice = '\n\nSelected environment: ' + (value?.answers?.env || 'Staging')
    }
    if (stop) return
    plan(1)
    if (o.access !== 'plan' && /edit|fix|patch|update|retry|implement|refactor/i.test(topic))
      item('edit', { files: demo.files })
    plan(2)
    const fail = /\bfail(?:ure|ed)?\b/i.test(topic)
    const fields = { command, cwd: o.folder, output: '', exitCode: null }
    item('command', fields, 'running')
    if (/long running|background scan/i.test(topic)) await pause(180000)
    for (const text of [
      'PASS  handler.test.ts\n',
      fail ? 'FAIL  retry.test.ts\nExpected 3, received 1' : 'PASS  retry.test.ts\n12 tests passed'
    ]) {
      if (stop) return
      await pause(250)
      fields.output += text
      sink({ event: 'delta', item: 'command', text })
    }
    item('command', { ...fields, exitCode: fail ? 1 : 0 }, fail ? 'failed' : 'done')
    if (fail) return sink({ event: 'complete', step: 'Failed', error: 'Retry limit assertion failed.' })
    if (o.access !== 'plan' && /after the tests/i.test(topic))
      item('edit', { files: demo.files }, 'done', 'late-edit')
    plan(3)
    const summary =
      prompt === 'Synthetic test'
        ? '**Local fixture** response'
        : demo.summary(topic) ||
          (/traffic|chart/i.test(topic)
            ? '**Failures peaked at 14:04** with six unsuccessful deliveries. The next four samples fell steadily to one.'
            : data
              ? 'The query groups delayed deliveries by carrier and lists the largest queues first.'
              : /retry|backoff/i.test(topic)
                ? '**The retry policy now preserves the last error.** The first retry waits 250 ms, then 500 ms, then one second. I added tests for temporary and permanent failures.'
                : 'All 12 checks passed.')
    const extra = /screenshot|image|picture/i.test(topic)
      ? '\n\n![Retry timeline](docs/retry timeline.svg)\n\nA file that is gone:\n\n![Old capture](docs/missing.png)'
      : data
        ? '\n\n```sql\n' + sql + '\n```'
        : /retry|backoff|table/i.test(topic)
          ? '\n\n| Attempt | Wait |\n| --- | ---: |\n| 1 | 250 ms |\n| 2 | 500 ms |\n| 3 | 1 s |\n\n```ts\nawait deliver(send, wait)\n```'
          : ''
    await stream(
      'text',
      summary + extra + choice + (/chart|graph|plot|traffic|Synthetic test/i.test(topic) ? chart : '')
    )
    if (stop) return
    const input = 3840 + topic.length * 97,
      output = 326 + topic.length * 11
    sink({
      event: 'usage',
      context: { used: input + output, size: 128000 },
      raw: { model: o.model || require('./providers/catalog.cjs').demoModels[o.index] },
      usage: { input, output, cached_input_tokens: Math.floor(input / 3) }
    })
    sink({ event: 'complete' })
  }
  function close() {
    stop = true
    halt.abort()
    clearTimeout(timer)
    wake?.()
    answer?.()
  }
  return { send, respond: (_, p) => answer?.(p), steer: () => true, interrupt: close, close }
}
function fixture(root, { instant = false } = {}) {
  const folder = path.join(root, 'Parcel API')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'Delivery notes')
  return {
    pick: (type) => (type === 'openDirectory' ? folder : null),
    provider: { demo: true, start: (o, sink) => start({ ...o, instant }, sink) }
  }
}
async function seedDemo(workspace, root) {
  const api = workspace.invoke
  const projects = ['Parcel API', 'Orbit Console', 'Beacon Worker', 'Mosaic Docs'].map((name) => {
    const folder = path.join(root, name)
    fs.mkdirSync(folder, { recursive: true })
    demo.project(folder, name)
    return workspace.registerProject(folder)
  })
  const now = Date.now()
  const titles = [
    'Review cancellation behavior',
    'Fix the empty search view',
    'Update retry limits',
    'Document the release workflow',
    'Chart delivery traffic',
    'Refactor keyboard navigation',
    'Investigate a failed job',
    'Search for outdated examples',
    'Review batch validation',
    'Implement the compact layout',
    'Background scan of delayed jobs',
    'Update the setup guide',
    'Request approval for smoke tests',
    'Fix retry backoff and review tests'
  ]
  for (const [i, title] of titles.entries()) {
    const id = await api('new', { folder: projects[i % 4], provider: i % 3 })
    await api('rename', { id, title })
    if ([4, 13].includes(i)) await api('pin', { id, value: true })
    const active = [10, 12].includes(i)
    if ([4, 8, 9, 13].includes(i)) {
      await api('send', {
        id,
        prompt: 'Can you inspect the delivery handler and summarize the current behavior?',
        instant: true
      })
      while ((await api('load', { id })).active) await new Promise((resolve) => setImmediate(resolve))
    }
    await api('send', { id, prompt: demo.prompts[i], instant: !active || i === 12 })
    if (!active) {
      for (let n = 0; n < 100 && (await api('load', { id })).active; n++)
        await new Promise((resolve) => setTimeout(resolve, 5))
      workspace.seedTime(id, now - (13 - i) ** 3 * 300000)
      if (i < 4) await api('settle', { id, value: true })
    }
  }
}
module.exports = Object.assign(fixture, { start, seedDemo })
