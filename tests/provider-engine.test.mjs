import { names as providerNames } from '../electron/providers/registry.cjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createWorkspace } from '../electron/workspace.cjs'
import fixture from '../electron/fixture.cjs'
import { relay } from '../electron/providers/relay.cjs'
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
function setup(t, { stuck, start } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-engine-'))
  const events = [],
    sessions = []
  const provider = {
    start(o, sink) {
      sessions.push(o.resume)
      if (start) return start(o, sink)
      if (stuck) return { send() {}, interrupt() {}, close() {}, respond() {} }
      return fixture.start({ ...o, instant: true }, sink)
    }
  }
  const open = () =>
    createWorkspace(root, {
      test: true,
      provider,
      push: (e) => events.push(e),
      confirm() {
        assert.fail('no dialogs')
      }
    })
  let workspace = open()
  t.after(() => {
    workspace.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    root,
    events,
    sessions,
    api: (...args) => workspace.invoke(...args),
    resume: () => workspace.resume(),
    restart(between) {
      workspace.close()
      between?.()
      workspace = open()
    }
  }
}
async function until(api, id, predicate) {
  for (let i = 0; i < 150; i++) {
    const state = await api('load', { id })
    if (predicate(state)) return state
    await wait(5)
  }
  assert.fail('thread did not reach expected state')
}
test('settings, steer, approval, queue with image, metadata, fork and progress deltas', async (t) => {
  const { api, events, sessions, restart } = setup(t)
  const id = await api('new')
  const settings = { access: 'edits', model: 'sonnet', provider: 1, effort: 'high' }
  assert.equal((await api('load', { id })).settings.access, 'ask')
  await api('configure', { id, ...settings })
  const other = await api('new')
  assert.deepEqual((await api('load', { id: other })).settings, settings)
  await api('settle', { id, value: true })
  const turn = await api('send', { id, prompt: 'approval and edit' })
  const waiting = await until(api, id, (x) => x.status === 'waiting')
  assert.equal(waiting.settled, false)
  const request = waiting.requests[0].id
  await assert.rejects(api('respond', { id: other, request, option: 'once' }))
  await api('send', { id, steer: true, prompt: 'also show output' })
  const item = await api('send', { id, prompt: 'remove me' })
  assert.equal(await api('unqueue', { id, item }), 'remove me')
  const [attachment] = await api('attachments', { id, op: 'paste', type: 'image/png', data: png })
  await api('send', { id, prompt: 'chart', attachments: [attachment.id] })
  assert.equal((await api('load', { id })).queue[0].attachments[0].url, attachment.preview)
  const queued = (await api('load', { id })).queue[0]
  assert.equal(await api('unqueue', { id, item: queued.id }), 'chart')
  const restored = await api('attachments', { id, op: 'list' })
  assert.deepEqual(restored, [attachment])
  await api('send', { id, prompt: 'chart', attachments: [restored[0].id] })
  await api('respond', { id, request, option: 'once' })
  await until(api, id, (x) => !x.active)
  assert.equal(sessions.length, 1)
  assert.ok(events.some((e) => e.event === 'request-closed'))
  assert.ok(events.some((e) => e.event === 'delta'))
  assert.ok(events.filter((e) => e.event === 'turn').every((e) => !e.turn.items))
  restart()
  const state = await api('load', { id })
  assert.equal(state.context.size, 128000)
  assert.ok(state.context.used > 1000)
  const [first, second] = state.history
  assert.equal(first.effort, 'high')
  assert.ok(first.usage.output > 100)
  assert.ok(first.items.some((i) => i.kind === 'user'))
  assert.equal(first.items.filter((i) => i.kind === 'text').length, 2)
  assert.equal(first.items.filter((i) => i.kind === 'command').length, 2)
  assert.equal(second.attachments[0].url, attachment.preview)
  assert.match(second.text, /hwork-chart/)
  const fork = await api('fork', { id, turn })
  assert.equal((await api('load', { id: fork })).history[0].items.length, first.items.length)
})
test('question, interrupt, restart and native resume', async (t) => {
  const { api, sessions, restart } = setup(t)
  const id = await api('new')
  await api('send', { id, prompt: 'question' })
  const { requests } = await until(api, id, (x) => x.requests.length)
  await api('respond', { id, request: requests[0].id, answers: { env: ['Canary'] } })
  const state = await until(api, id, (x) => !x.active)
  assert.match(state.history[0].text, /Canary/)
  const turn = await api('send', { id, prompt: 'approval' })
  await until(api, id, (x) => x.requests.length)
  await api('stop', { id, turn })
  await until(api, id, (x) => !x.active)
  await api('send', { id, prompt: 'approval' })
  await until(api, id, (x) => x.requests.length)
  restart()
  assert.equal((await api('load', { id })).history.at(-1).step, 'Interrupted')
  assert.equal((await api('load', { id })).status, 'idle')
  await api('send', { id, prompt: 'continue' })
  await until(api, id, (x) => !x.active)
  assert.ok(sessions[1])
  assert.equal(sessions[1], sessions[2])
})
test('a reply cut off by closing goes on once, in the same session', async (t) => {
  const { api, sessions, restart, resume, root } = setup(t)
  const id = await api('new')
  await api('send', { id, prompt: 'approval' })
  await until(api, id, (x) => x.requests.length)
  const stopped = await api('new')
  await api('send', { id: stopped, prompt: 'approval' })
  await until(api, stopped, (x) => x.requests.length)
  await api('stop', { id: stopped })
  await api('draft', { id, value: 'half written' })
  restart()
  resume()
  const state = await until(api, id, (x) => x.history.length === 2 && !x.active)
  assert.equal(state.history[0].step, 'Interrupted')
  assert.equal(state.history[0].resumed, undefined)
  assert.equal(state.history[1].resumed, true)
  assert.equal(state.history[1].step, 'Done')
  assert.equal(state.draft, 'half written')
  assert.equal(sessions.length, 3)
  assert.ok(sessions[2])
  assert.equal((await api('load', { id: stopped })).history.length, 1)
  restart()
  resume()
  assert.equal((await api('load', { id })).history.length, 2)

  // A crash leaves the turn unfinished, and a CLI that ended first leaves it failed.
  for (const [i, sql] of [
    "UPDATE turns SET step='command',finished=NULL WHERE id=?",
    "UPDATE turns SET step='Failed',error='Provider connection ended.' WHERE id=?"
  ].entries()) {
    const newest = (await api('load', { id })).history.at(-1).id
    restart(() => {
      const db = new DatabaseSync(join(root, 'workspace.sqlite'))
      db.prepare(sql).run(newest)
      if (i) db.prepare('INSERT INTO cut_turns VALUES(?)').run(newest)
      db.close()
    })
    resume()
    const next = await until(api, id, (x) => x.history.length === 3 + i && !x.active)
    assert.equal(next.history.at(-2).step, 'Interrupted')
    assert.equal(next.history.at(-2).error, '')
  }
})
test('a reply that keeps being cut off is left alone, and a new message wins', async (t) => {
  const { api, restart, resume } = setup(t, { stuck: true })
  const id = await api('new')
  await api('send', { id, prompt: 'work' })
  for (let i = 0; i < 8; i++) {
    restart()
    resume()
  }
  const { history } = await api('load', { id })
  assert.equal(history.length, 6)
  assert.equal(history.filter((x) => x.resumed).length, 5)
  const other = await api('new')
  await api('send', { id: other, prompt: 'work' })
  restart()
  await api('send', { id: other, prompt: 'something else' })
  resume()
  assert.equal((await api('load', { id: other })).history.length, 2)
})
test('a lost CLI counts as cut off only when hwork closes right after', async (t) => {
  let sink
  const { api, restart, resume } = setup(t, {
    start: (o, emit) => {
      sink = emit
      return { send() {}, interrupt() {}, close() {}, respond() {} }
    }
  })
  const id = await api('new')
  await api('send', { id, prompt: 'work' })
  await until(api, id, () => sink)
  sink({ event: 'complete', step: 'Failed', lost: true, error: 'Provider connection ended.' })
  assert.equal((await until(api, id, (x) => !x.active)).history[0].step, 'Failed')
  restart()
  resume()
  const { history } = await api('load', { id })
  assert.equal(history[0].step, 'Interrupted')
  assert.equal(history[1].resumed, true)
})
test('session relay refuses idle and stale routes, forwards the current run only', async (t) => {
  const bridge = relay({
    handle(req, res) {
      res.end(req.url + ' ' + req.headers.authorization)
    }
  })
  t.after(() => bridge.close())
  const { url, headers } = await bridge.ready
  const send = () => fetch(url, { method: 'POST', headers })
  assert.equal((await send()).status, 403)
  bridge.set({ path: '/first', headers: { Authorization: 'one' } })
  assert.equal(await (await send()).text(), '/first one')
  bridge.set({ path: '/next', headers: { Authorization: 'two' } })
  assert.equal(await (await send()).text(), '/next two')
  bridge.set(null)
  assert.equal((await send()).status, 403)
})
test('offline catalog provides all drivers and requested model IDs', async (t) => {
  const { api } = setup(t)
  assert.equal((await api('defaults')).access, 'ask')
  const defaults = await api('defaults', {
    provider: 2,
    access: 'plan',
    effort: 'high',
    model: 'example/test'
  })
  const thread = await api('new')
  assert.deepEqual((await api('load', { id: thread })).settings, defaults)
  await api('defaults', { provider: 1 })
  assert.deepEqual((await api('load', { id: thread })).settings, defaults)
  const rows = await api('catalog')
  assert.equal(rows.length, providerNames.length)
  assert.equal(rows[0].default, 'gpt-6.3-astra')
  assert.ok(rows[0].models.some((x) => x.id === 'gpt-6.3-astra'))
  assert.ok(rows[1].models.some((x) => x.id === 'claude-fable-5-2'))
})
test('resource prompts are scoped and every provider endpoint closes once', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-endpoints-'))
  let closed = 0,
    respond
  const ws = createWorkspace(root, {
    test: true,
    provider: {
      start(o, sink) {
        return {
          send() {
            sink({ event: 'session', id: '94a31650-906a-41b1-89dc-f52563074383' })
            respond = (step) => sink({ event: 'complete', step })
          },
          close() {},
          interrupt() {}
        }
      }
    },
    agentEndpoint: () => ({
      url: 'http://localhost/mcp',
      headers: { Authorization: 'Bearer fake' },
      close() {
        closed++
      }
    })
  })
  t.after(() => {
    ws.close()
    rmSync(root, { recursive: true, force: true })
  })
  const id = await ws.invoke('new')
  for (const [index, step] of ['Done', 'Failed', 'Stopped'].entries()) {
    const turn = await ws.invoke('send', { id, prompt: 'test' })
    const result = ws.ask({
      thread: id,
      turn,
      title: 'Allow read?',
      options: [{ id: 'once', label: 'Once' }]
    })
    const state = await ws.invoke('load', { id })
    assert.equal(state.requests[0].kind, 'approval')
    await ws.invoke('respond', { id, request: state.requests[0].id, option: 'once' })
    assert.equal(await result, 'once')
    if (step === 'Stopped') await ws.invoke('stop', { id, turn })
    else respond(step)
    await until(ws.invoke, id, (x) => !x.active)
    assert.equal(closed, index + 1)
  }
})
test('the model names a new thread, and a manual rename wins', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-titles-'))
  const asked = []
  let answer
  const ws = createWorkspace(root, {
    test: true,
    title: (request) => {
      asked.push(request.prompt)
      return new Promise((resolve) => (answer = resolve))
    },
    provider: {
      start: (_o, sink) => ({
        send: () => sink({ event: 'complete', step: 'Done' }),
        close() {},
        interrupt() {}
      })
    }
  })
  t.after(() => {
    ws.close()
    rmSync(root, { recursive: true, force: true })
  })
  const title = async (id) => (await ws.invoke('load', { id })).title
  const first = await ws.invoke('new')
  await ws.invoke('send', { id: first, prompt: 'why is the retry slow?' })
  assert.equal(await title(first), 'why is the retry slow?')
  answer('Slow retry')
  await until(ws.invoke, first, (x) => x.title === 'Slow retry' && !x.active)
  await ws.invoke('send', { id: first, prompt: 'and now?' })
  assert.equal(asked.length, 1)

  const second = await ws.invoke('new')
  await ws.invoke('send', { id: second, prompt: 'other' })
  await ws.invoke('rename', { id: second, title: 'Mine' })
  answer('Generated')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(await title(second), 'Mine')

  assert.equal(await ws.invoke('titles', { value: false }), false)
  await ws.invoke('send', { id: await ws.invoke('new'), prompt: 'quiet' })
  assert.equal(asked.length, 2)
})
test('plan relay refuses resource writes even when a provider attempts them', async (t) => {
  const bridge = relay(
    {
      handle(req, res) {
        res.end('ok')
      }
    },
    'plan'
  )
  t.after(() => bridge.close())
  const { url, headers } = await bridge.ready
  bridge.set({ path: '/plan', headers: { Authorization: 'one' } })
  const send = (name) =>
    fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ method: 'tools/call', params: { name } })
    })
  assert.equal((await send('ssh_run')).status, 403)
  assert.equal((await send('db_execute')).status, 403)
  assert.equal((await send('db_query')).status, 200)
})
test('demo seeds timed histories, catalog models, sample limits and realistic SQL', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-seeded-'))
  const ws = createWorkspace(root, { test: true, ...fixture(root) })
  t.after(() => {
    ws.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  await fixture.seedDemo(ws, root)
  const { items, limits, folders } = await ws.invoke('list')
  assert.equal(folders.length, 4)
  assert.deepEqual(
    limits.map((x) => x.used),
    [38, 61, 72, 24]
  )
  assert.ok(items.some((x) => x.status === 'waiting'))
  assert.ok(items.some((x) => x.status === 'working'))
  const catalog = await ws.catalog()
  for (const row of items.filter((x) => x.status === 'idle' && x.folder)) {
    const { history } = await ws.invoke('load', { id: row.id })
    for (const turn of history) {
      assert.ok(turn.finished - turn.started >= 8000)
      assert.ok(turn.tokens > 1000)
      assert.equal(turn.model, catalog[row.provider].default)
      assert.doesNotMatch(turn.text, /SELECT 1|Suite \\?\| Passed/)
    }
    if (row.title.includes('Chart')) assert.match(history.at(-1).text, /FROM deliveries/)
  }
})
test('queued messages keep their images and never replace the draft', async (t) => {
  const { api } = setup(t)
  const id = await api('new')
  const first = await api('send', { id, prompt: 'approval' })
  await until(api, id, (x) => x.requests.length)
  const [image] = await api('attachments', { id, op: 'paste', type: 'image/png', data: png })
  await api('send', { id, prompt: 'queued with image', attachments: [image.id] })
  const [entry] = (await api('load', { id })).queue
  await api('draft', { id, value: 'a newer idea' })
  await api('stop', { id, turn: first })
  await until(api, id, (x) => !x.active)
  await api('sendQueued', { id, item: entry.id })
  await assert.rejects(api('sendQueued', { id, item: entry.id }))
  const sent = await until(api, id, (x) => !x.active)
  assert.equal(sent.queue.length, 0)
  assert.equal(sent.history.at(-1).prompt, 'queued with image')
  assert.equal(sent.history.at(-1).attachments[0].url, image.preview)
  assert.equal(sent.draft, 'a newer idea')

  await api('send', { id, prompt: 'approval' })
  const busy = await until(api, id, (x) => x.requests.length)
  assert.equal(busy.draft, '')
  await api('send', { id, prompt: 'runs next' })
  await api('draft', { id, value: 'still typing' })
  await api('respond', { id, request: busy.requests[0].id, option: 'once' })
  const done = await until(api, id, (x) => !x.active && !x.queue.length)
  assert.equal(done.history.at(-1).prompt, 'runs next')
  assert.equal(done.draft, 'still typing')
})
test('steering and queueing clear only the draft that was sent', async (t) => {
  const { api } = setup(t)
  const id = await api('new')
  const draft = async () => (await api('load', { id })).draft
  await api('send', { id, prompt: 'approval' })
  await until(api, id, (x) => x.requests.length)
  for (const steer of [true, false]) {
    await api('draft', { id, value: 'also check' })
    await api('send', { id, steer, prompt: 'also check the output' })
    assert.equal(await draft(), '')
    await api('draft', { id, value: 'something else' })
    await api('send', { id, steer, prompt: 'also check the output' })
    assert.equal(await draft(), 'something else')
  }
})
test('an aborted resource prompt closes its card', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-abort-'))
  const ws = createWorkspace(root, {
    test: true,
    provider: { start: () => ({ send() {}, close() {}, interrupt() {} }) }
  })
  t.after(() => {
    ws.close()
    rmSync(root, { recursive: true, force: true })
  })
  const id = await ws.invoke('new')
  const turn = await ws.invoke('send', { id, prompt: 'test' })
  const abort = new AbortController()
  const ask = { thread: id, turn, title: 'Allow?', options: [{ id: 'once', label: 'Once' }] }
  const answer = ws.ask({ ...ask, signal: abort.signal })
  assert.equal((await ws.invoke('load', { id })).requests.length, 1)
  abort.abort()
  assert.equal(await answer, 'deny')
  assert.equal((await ws.invoke('load', { id })).requests.length, 0)
  assert.equal(await ws.ask({ ...ask, signal: abort.signal }), 'deny')
})
