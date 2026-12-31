import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { createServers } from '../electron/servers/index.cjs'
import { createAgentTools } from '../electron/agent/index.cjs'
import { createWorkspace } from '../electron/workspace.cjs'
import { startDemoServer } from '../electron/demo/ssh.cjs'
import { plain, reader } from '../electron/servers/control.cjs'

async function setup(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'hwork-control-'))
  const demo = await startDemoServer()
  const events = []
  const cleanup = []
  const servers = createServers(root, { ui: {}, push: (frame) => void events.push(frame) })
  t.after(async () => {
    for (const done of cleanup) done()
    servers.close()
    await demo.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const { id } = await servers.seed(
    { name: 'Orbit', host: demo.host, port: demo.port, username: demo.username, auth: 'password' },
    demo.password,
    demo.fingerprint
  )
  await servers('connect', { id })
  const use = (name, args = {}, signal) => servers.control(id, 'chat', name, args, signal)
  const terminals = async () => (await servers('list')).find((row) => row.id === id).terminals
  return { root, servers, id, events, use, terminals, cleanup }
}

test('Terminal output reads like the screen it was printed on', () => {
  assert.equal(plain('\x1b[32mok\x1b[0m\r\ndone\r\n'), 'ok\ndone\n')
  assert.equal(plain('10%\r50%\r100%\r\n'), '100%\n')
  assert.equal(plain('abc\b\b\x1b[Kx'), 'ax')
  assert.equal(plain('one\r\ntwo\r\n\x1b[2A\x1b[2Knew\r\n\r\nend'), 'new\ntwo\nend')
  assert.equal(plain('\x1b]0;title\x07text'), 'text')
  assert.equal(plain('old\x1b[2J\x1b[Hfresh'), 'fresh')
  assert.equal(plain('a'.repeat(12) + '\r\nb', 28, 5), 'a'.repeat(12) + '\nb')
})

test('Marks are found when they arrive in pieces and never reach the screen', () => {
  const read = reader('abc')
  const parts = [...'one\x1b]7733;abc;start\x07two\x1b[1m\x1b]7733;abc;3\x07'].flatMap((c) => read(c))
  assert.equal(parts.map((p) => p.text ?? '').join(''), 'onetwo\x1b[1m')
  assert.deepEqual(
    parts.flatMap((p) => p.mark ?? []),
    ['start', '3']
  )
  assert.equal(reader('abc')('\x1b]7733;other;0\x07')[0].text, '\x1b]7733;other;0\x07')
})

test(
  'A chat types in a terminal of its own and reads the result there',
  { timeout: 20000 },
  async (t) => {
    const { servers, id, events, use, terminals } = await setup(t)
    await assert.rejects(use('terminal_read'), /no terminal yet/)
    assert.equal(await use('terminal_run', { command: 'whoami' }), 'orbit\n[finished, exit code 0]')
    const own = (await terminals()).find((term) => term.chat === 'chat')
    assert.equal((await terminals()).length, 2)
    assert.match(
      await use('terminal_run', { command: 'cat nothing' }),
      /not found\n\[finished, exit code 1\]/
    )
    await use('terminal_run', { command: 'cd /var/log' })
    assert.match(await use('terminal_run', { command: 'pwd' }), /^\/var\/log\n/)
    assert.equal((await terminals()).length, 2, 'It keeps using the same terminal')

    const seen = events
      .filter((e) => e.event === 'term' && e.id === own.id)
      .map((e) => e.data)
      .join('')
    assert.match(seen, /whoami/, 'The person sees the command')
    assert.doesNotMatch(seen, /__hwork|7733/, 'but not how its end is noticed')
    assert.match(await use('terminal_read'), /\$ whoami\norbit[^]*\[at the prompt\]$/)

    assert.match(
      await use('terminal_run', { command: 'tail -f /var/log/api.log', wait: 1 }),
      /still running/
    )
    await assert.rejects(use('terminal_run', { command: 'ls' }), /program is running/)
    assert.match(await use('terminal_input', { key: 'ctrl_c' }), /exit code 130/)

    await servers('input', { id, terminalId: own.id, text: 'rm -r ' })
    await assert.rejects(use('terminal_run', { command: '/tmp' }), /unfinished text/)
    await servers('input', { id, terminalId: own.id, text: '\x03' })
    await wait(100)
    assert.match(await use('terminal_run', { command: 'whoami' }), /^orbit/)

    await assert.rejects(use('terminal_run', { command: 'ls\x1b[201~' }), /control characters/)
    await assert.rejects(use('terminal_input', { text: 'a\rb' }), /one line/)
    await assert.rejects(use('terminal_input', { key: 'f13' }), /Unknown key/)

    const stop = new AbortController()
    const pending = use('terminal_run', { command: 'tail -f /var/log/api.log' }, stop.signal)
    await wait(200)
    await assert.rejects(use('terminal_read'), /Another call/)
    stop.abort()
    await assert.rejects(pending, /Cancelled/)
    await wait(100)
    assert.match(
      await use('terminal_run', { command: 'whoami' }),
      /^orbit/,
      'Stopping ends the command'
    )

    await servers('closeTerminal', { id, terminalId: own.id })
    await wait(100)
    assert.match(await use('terminal_run', { command: 'whoami' }), /^orbit/, 'A closed one is replaced')
  }
)

test('A person can hand over a terminal of their own', { timeout: 20000 }, async (t) => {
  const { servers, id, events, use, terminals } = await setup(t)
  const [{ id: mine }] = await terminals()
  await servers('input', { id, terminalId: mine, text: 'cd /etc\r' })
  await servers('bind', { id, thread: 'chat', terminalId: mine })
  await wait(100)
  assert.match(await use('terminal_read'), /cd \/etc/)
  assert.equal(await use('terminal_run', { command: 'pwd' }), '/etc\n[finished]')
  assert.match(await use('terminal_run', { command: 'cd /tmp' }), /\[finished\]/)
  assert.deepEqual(await terminals(), [{ id: mine, chat: 'chat' }])
  assert.doesNotMatch(events.map((e) => e.data ?? '').join(''), /__hwork/, 'Nothing is set up in it')
  await servers('bind', { id, thread: 'chat', terminalId: null })
  await assert.rejects(use('terminal_read'), /no terminal yet/)
  await assert.rejects(servers('bind', { id, thread: 'chat', terminalId: 'x' }), /not found/)
})

test('Terminal tools need a grant and say what they will type', { timeout: 20000 }, async (t) => {
  const { root, servers, id, terminals, cleanup } = await setup(t)
  const workspace = createWorkspace(root, { test: true, servers, push() {}, provider: { start() {} } })
  const asks = []
  let answer = 'deny'
  const agent = createAgentTools({
    root,
    servers,
    databases: async () => [],
    serverOf: workspace.serverOf,
    ask: async (p) => (asks.push(p), answer)
  })
  const web = http.createServer(agent.handle).listen(0, '127.0.0.1')
  await once(web, 'listening')
  cleanup.push(() => {
    agent.close()
    workspace.close()
    web.closeAllConnections()
    web.close()
  })
  agent.setOrigin('http://127.0.0.1:' + web.address().port)
  const thread = await workspace.invoke('new', { server: id })
  await assert.rejects(workspace.invoke('new', { server: 'missing' }), /Unknown server/)
  const row = (await workspace.invoke('list')).items.find((item) => item.id === thread)
  assert.equal(row.server, id)
  assert.equal((await workspace.invoke('load', { id: thread })).settings.access, 'ask')

  const endpoint = agent.endpoint(thread, 'turn')
  const other = agent.endpoint(await workspace.invoke('new', { folder: '' }), 'turn')
  const call = async (name, args = {}, ep = endpoint) => {
    const response = await fetch(ep.url, {
      method: 'POST',
      headers: ep.headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args }
      })
    })
    const { result } = await response.json()
    return { text: result.content[0].text, failed: !!result.isError }
  }
  assert.match((await call('list_resources')).text, /Orbit/)
  assert.doesNotMatch((await call('list_resources', {}, other)).text, /Orbit/)

  const command = { resource: id, command: 'whoami' }
  assert.ok((await call('terminal_run', command)).failed)
  assert.equal(asks[0].command, 'whoami')
  assert.equal((await terminals()).length, 1, 'A denied command opens nothing')
  assert.ok((await call('terminal_run', { ...command, command: 'a\x07' })).failed)
  assert.equal(asks.length, 1, 'What cannot run is not asked')

  await agent.grants('set', { thread, kind: 'servers', resource: id, level: 'read' })
  assert.ok((await call('terminal_run', command)).failed, 'Reading does not include running')
  assert.equal(asks.length, 2)
  assert.match((await call('terminal_read', { resource: id })).text, /no terminal yet/)
  assert.equal(asks.length, 2)

  await agent.grants('set', { thread, kind: 'servers', resource: id, level: 'write' })
  assert.match((await call('terminal_run', command)).text, /orbit\n\[finished, exit code 0\]/)
  const running = call('terminal_run', { resource: id, command: 'tail -f /var/log/api.log' })
  await wait(300)
  await agent.grants('revoke', { thread, kind: 'servers', resource: id })
  assert.ok((await running).failed)
  answer = 'once'
  assert.match((await call('terminal_run', command)).text, /orbit/, 'Revoking stopped the command')
  assert.doesNotMatch(fs.readFileSync(join(root, 'resource-audit.jsonl'), 'utf8'), /whoami|api\.log/)

  // The access of this chat does not become the default for other threads.
  await workspace.invoke('defaults', { access: 'edits' })
  await workspace.invoke('configure', { id: thread, provider: 1, access: 'ask' })
  assert.equal((await workspace.invoke('defaults')).access, 'edits')
  assert.equal((await workspace.invoke('defaults')).provider, 1)
})
