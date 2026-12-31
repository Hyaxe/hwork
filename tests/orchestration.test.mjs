import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkspace } from '../electron/workspace.cjs'
import { createAgentTools } from '../electron/agent/index.cjs'
import { relay } from '../electron/providers/relay.cjs'

/** A provider whose turns end when the test says so. */
async function setup(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-orchestration-'))
  const turns = []
  let ws
  const agent = createAgentTools({
    root,
    servers: async () => [],
    databases: async () => [],
    ask: () => 'deny',
    orchestrator: () => ws.orchestrator
  })
  const server = http.createServer(agent.handle).listen(0, '127.0.0.1')
  await once(server, 'listening')
  agent.setOrigin('http://127.0.0.1:' + server.address().port)
  const open = () =>
    createWorkspace(root, {
      test: true,
      agentEndpoint: (thread, turn) => agent.endpoint(thread, turn),
      push() {},
      ...options,
      provider: {
        start(o, sink) {
          const id = o.resume || (o.index === 2 ? 'ses_' : '') + randomUUID()
          return {
            send({ prompt }) {
              sink({ event: 'session', id })
              const turn = {
                o,
                prompt,
                done(text, step = 'Done') {
                  sink({
                    event: 'item',
                    item: { id: randomUUID(), kind: 'text', text, status: 'done' }
                  })
                  sink({ event: 'complete', step, error: step === 'Failed' ? 'Out of quota.' : '' })
                }
              }
              turns.push(turn)
            },
            interrupt() {},
            close() {}
          }
        }
      }
    })
  ws = open()
  const reopen = () => {
    ws.close()
    ws = open()
    ws.resume()
  }
  t.after(() => {
    agent.close()
    ws.close()
    server.closeAllConnections()
    server.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const until = async (check) => {
    for (let i = 0; i < 300; i++) {
      const value = await check()
      if (value) return value
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.fail('Timed out')
  }
  const rpc = async (turn, method, params) =>
    (
      await (
        await fetch(turn.o.endpoint.url, {
          method: 'POST',
          headers: turn.o.endpoint.headers,
          body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params })
        })
      ).json()
    ).result
  const call = async (turn, name, args = {}) => {
    const { isError, content } = await rpc(turn, 'tools/call', { name, arguments: args })
    return isError
      ? { error: content[0].text }
      : JSON.parse(content[0].text.split('\n').slice(1).join('\n'))
  }
  const begin = async (access = 'edits', prompt = 'Lead the work') => {
    const id = await ws.invoke('new')
    await ws.invoke('configure', { id, provider: 0, access })
    const at = turns.length
    await ws.invoke('send', { id, prompt })
    return { id, turn: await until(() => turns[at]) }
  }
  return { ws, reopen, turns, until, rpc, call, begin, load: (id) => ws.invoke('load', { id }) }
}

test('a chat puts another model to work and receives its report once', async (t) => {
  const { ws, turns, until, rpc, call, begin, load } = await setup(t)
  const { id, turn } = await begin()
  assert.match(turn.o.instructions, /delegate_task/)
  assert.equal((await rpc(turn, 'initialize', {})).instructions, undefined, 'Codex has them already')
  const { agents, you } = await call(turn, 'list_agents')
  assert.equal(you.access, 'edits')
  assert.ok(agents.find((x) => x.provider === 'claude').models.length)

  const first = await call(turn, 'delegate_task', {
    task: 'Review the parser',
    title: 'Parser review',
    model: 'claude-sonnet-5-6',
    effort: 'high',
    access: 'full'
  })
  const second = await call(turn, 'delegate_task', { task: 'Read the docs', access: 'plan' })
  await until(() => turns.length === 3)
  const child = await load(first.task)
  assert.equal(child.owner, id)
  assert.equal(child.title, 'Parser review')
  // Broader access than the owner's is lowered, narrower stays.
  assert.deepEqual(child.settings, {
    provider: 1,
    model: 'claude-sonnet-5-6',
    effort: 'high',
    access: 'edits'
  })
  assert.equal((await load(second.task)).settings.access, 'plan')
  assert.match(turns[1].prompt, /You are a subagent[^]*Review the parser$/)
  assert.equal(child.history[0].prompt, 'Review the parser')
  const items = (await load(id)).history[0].items.filter((x) => x.kind === 'subagent')
  assert.deepEqual(
    items.map((x) => [x.thread, x.provider]),
    [
      [first.task, 1],
      [second.task, 0]
    ]
  )

  // Subagents cannot delegate, and only their owner controls them.
  assert.ok(!(await rpc(turns[1], 'tools/list')).tools.some((x) => x.name === 'delegate_task'))
  assert.match((await call(turns[1], 'delegate_task', { task: 'More' })).error, /cannot delegate/)
  const other = await begin()
  assert.match((await call(other.turn, 'task_cancel', { task: first.task })).error, /Unknown task/)

  // Reading a report through task_status delivers it, so only the other one becomes a message.
  const waiting = call(turn, 'task_status', { wait: 5 })
  turns[1].done('The parser is fine.')
  const read = await waiting
  assert.equal(read.find((x) => x.task === first.task).report, 'The parser is fine.')
  turns[2].done('The docs are stale.')
  await until(async () => !(await load(second.task)).active)
  assert.equal((await load(id)).history.length, 1)
  turn.done('Waiting for the reports.')
  const next = await until(async () => {
    const row = await load(id)
    return row.history.length === 2 && row
  })
  assert.match(next.history[1].prompt, /The docs are stale/)
  assert.doesNotMatch(next.history[1].prompt, /parser is fine/)
  assert.deepEqual(next.history[1].reports, [
    { thread: second.task, title: 'Read the docs', status: 'done' }
  ])
  const rows = (await ws.invoke('list')).items
  assert.equal(rows.find((x) => x.id === first.task).owner, id)
})

test('follow-ups, failures and stops reach the right chat', async (t) => {
  const { ws, turns, until, call, begin, load } = await setup(t)
  const { id, turn } = await begin()
  const task = (await call(turn, 'delegate_task', { task: 'Count files' })).task
  await until(() => turns.length === 2)
  turn.done('Delegated.')
  await until(async () => !(await load(id)).active)
  turns[1].done('', 'Failed')
  const lead = await until(() => turns[2])
  assert.match(lead.prompt, /failed[^]*Out of quota/)

  await call(lead, 'task_send', { task, message: 'Try again' })
  const retry = await until(() => turns[3])
  assert.match(retry.prompt, /Try again$/)
  await ws.invoke('stop', { id, turn: (await load(id)).foreground })
  await until(async () => !(await load(task)).active)
  assert.equal((await load(task)).history.at(-1).step, 'Stopped')
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.equal((await load(id)).history.length, 2)

  await ws.invoke('archive', { id })
  assert.equal((await load(task)).archived, 1)
})

test('a chat cannot gain access through another chat or an unknown provider', async (t) => {
  const { ws, turns, until, call, begin } = await setup(t)
  const wide = await ws.invoke('new')
  await ws.invoke('configure', { id: wide, provider: 0, access: 'full' })
  const { turn, id } = await begin('ask')
  assert.match((await call(turn, 'send_to_chat', { chat: wide, message: 'x' })).error, /broader access/)
  assert.match(
    (await call(turn, 'delegate_task', { task: 'x', provider: 'muse' })).error,
    /not available/
  )
  assert.match((await call(turn, 'delegate_task', { task: 'x', model: 'nope-9' })).error, /list_agents/)
  assert.match((await call(turn, 'delegate_task', { task: 'x', extra: 'y' })).error, /Unknown argument/)
  assert.match(
    (await call(turn, 'delegate_task', { task: 'x', isolation: 'worktree' })).error,
    /needs a Git project/
  )
  const chat = await call(turn, 'create_chat', { message: 'Hello', title: 'Separate' })
  await until(() => turns.length === 2)
  const row = (await ws.invoke('list')).items.find((x) => x.id === chat.chat)
  assert.equal(row.owner, null)
  assert.ok((await call(turn, 'list_chats', { query: 'separate' })).some((x) => x.chat === chat.chat))
  assert.equal((await call(turn, 'read_chat', { chat: chat.chat })).messages[0].user, 'Hello')
  for (let i = 0; i < 8; i++) assert.ok((await call(turn, 'delegate_task', { task: 'n' + i })).task)
  assert.match((await call(turn, 'delegate_task', { task: 'n9' })).error, /At most 8/)
  await assert.rejects(ws.invoke('archive', { id }), /Stop active/)
})

test('a worktree subagent works in its own folder with the same links', async (t) => {
  const made = []
  const project = mkdtempSync(join(tmpdir(), 'hwork-tree-'))
  t.after(() => rmSync(project, { recursive: true, force: true }))
  const { ws, turns, until, call, load } = await setup(t, {
    worktree: async (folder, branch) => {
      made.push([folder, branch])
      return project + '-copy'
    }
  })
  const folder = ws.registerProject(project)
  const id = await ws.invoke('new', { folder })
  await ws.invoke('configure', { id, provider: 0, access: 'edits' })
  await ws.invoke('link', { id, key: 'databases:one', enabled: true })
  await ws.invoke('send', { id, prompt: 'Lead' })
  await until(() => turns[0])
  const result = call(turns[0], 'delegate_task', { task: 'Fix it', isolation: 'worktree' })
  const request = await until(async () => (await load(id)).requests[0])
  assert.match(request.title, /worktree/)
  assert.equal(made.length, 0)
  await ws.invoke('respond', { id, request: request.id, option: 'once' })
  const { task, branch } = await result
  assert.match(branch, /^hwork\/fix-it-/)
  const child = await load(task)
  assert.equal(child.folder, project + '-copy')
  assert.deepEqual(child.links, ['databases:one'])
  ws.checkFolder(child.folder)
  assert.ok(!(await ws.invoke('list')).folders.includes(child.folder))
})

test('a planning chat can delegate reading but not reach other chats', async (t) => {
  const bridge = relay({ handle: (req, res) => res.end('ok') }, 'plan')
  t.after(() => bridge.close())
  const { url, headers } = await bridge.ready
  bridge.set({ path: '/plan', headers: { Authorization: 'one' } })
  const send = async (name) =>
    (
      await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ method: 'tools/call', params: { name } })
      })
    ).status
  assert.equal(await send('delegate_task'), 200)
  assert.equal(await send('send_to_chat'), 403)
  assert.equal(await send('create_chat'), 403)
})

test('a subagent cut off by closing goes on and still reports', async (t) => {
  const { reopen, turns, until, call, begin, load } = await setup(t)
  const { id, turn } = await begin()
  const { task } = await call(turn, 'delegate_task', { task: 'Review the parser' })
  await until(() => turns.length === 2)
  turn.done('Waiting for the review.')
  await until(async () => !(await load(id)).active)
  reopen()
  const again = await until(() => turns[2])
  assert.equal(again.o.thread, task)
  assert.equal(again.o.resume !== undefined, true)
  assert.match(
    again.prompt,
    /You are a subagent[^]*Review the parser[^]*Continue where you left off\.$/
  )
  again.done('The parser is fine.')
  const report = await until(() => turns[3])
  assert.equal(report.o.thread, id)
  assert.match(report.prompt, /The parser is fine\./)
})
