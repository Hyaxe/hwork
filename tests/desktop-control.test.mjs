import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import sharp from 'sharp'
import { startDemoDesktop } from '../electron/demo/desktop.cjs'
import { startDemoServer } from '../electron/demo/ssh.cjs'
import { createAgentTools } from '../electron/agent/index.cjs'
import { clip } from '../electron/providers/items.cjs'
import { check, combination, place, shrink } from '../electron/servers/desktop/control.cjs'
import { createServers } from '../electron/servers/index.cjs'

async function setup(t, size = { width: 800, height: 600, scale: 100 }) {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'hwork-desktop-'))
  const demo = await startDemoDesktop()
  const servers = createServers(root, {
    ui: {},
    desktopEngine: path.resolve('electron/demo/desktop-worker.cjs')
  })
  const { id } = await servers.seed(
    {
      name: 'Orbit',
      protocol: 'rdp',
      host: demo.host,
      port: demo.port,
      username: demo.username,
      auth: 'password'
    },
    demo.password
  )
  await servers('connect', { id, size })
  const asks = []
  const state = { answer: 'deny', chats: [] }
  const chats = async () => (await servers('list')).find((row) => row.id === id).chats
  const agent = createAgentTools({
    root,
    servers,
    databases: async () => [],
    serverOf: () => id,
    ask: async (question) => {
      asks.push(question)
      state.chats = await chats()
      return state.answer
    }
  })
  const web = http.createServer(agent.handle).listen(0, '127.0.0.1')
  await once(web, 'listening')
  t.after(async () => {
    agent.close()
    servers.close()
    web.closeAllConnections()
    web.close()
    await demo.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  agent.setOrigin('http://127.0.0.1:' + web.address().port)
  /** One reply of a chat, with its tools. */
  function reply(thread = 'chat', turn = 'turn') {
    const endpoint = agent.endpoint(thread, turn)
    const use = async (name, args = {}) => {
      const response = await fetch(endpoint.url, {
        method: 'POST',
        headers: endpoint.headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: { resource: id, ...args } }
        })
      })
      const { isError, content } = (await response.json()).result
      return { failed: !!isError, text: content[0].text, image: content[1] }
    }
    return { use, close: endpoint.close }
  }
  const allow = (level, thread = 'chat') =>
    agent.grants('set', { thread, kind: 'servers', resource: id, level })
  return { root, servers, id, agent, asks, state, chats, reply, allow }
}
const measure = ({ image }) => sharp(Buffer.from(image.data, 'base64')).metadata()

test('Points, sizes and keys reach the right place', () => {
  assert.deepEqual(shrink({ width: 1200, height: 800 }), { width: 1200, height: 800 })
  for (const size of [
    { width: 3840, height: 2160 },
    { width: 600, height: 4000 }
  ]) {
    const seen = shrink(size)
    assert.ok(Math.max(seen.width, seen.height) <= 1568 && seen.width * seen.height < 1.16e6)
    assert.deepEqual(place(seen.width / 2, seen.height / 2, size).x >> 3, size.width >> 4)
    const last = place(seen.width - 1, seen.height - 1, size)
    assert.ok(last.x < size.width && last.y < size.height && last.x > size.width - 5)
  }
  assert.deepEqual(place(0, 0, { width: 800, height: 600 }), { x: 0, y: 0 })
  assert.throws(() => place(800, 0, { width: 800, height: 600 }), /outside of the picture/)

  assert.deepEqual(combination('ctrl+shift+S'), [0x1d, 0x2a, 0x1f])
  assert.deepEqual(combination('win'), [0xe05b])
  assert.deepEqual(combination('alt+f4'), [0x38, 0x3e])
  // Where the letter is on French, German and Swiss French keyboards.
  assert.deepEqual(combination('ctrl+a', 0x40c), [0x1d, 0x10])
  assert.deepEqual(combination('ctrl+z', 0x407), [0x1d, 0x15])
  assert.deepEqual(combination('ctrl+z', 0x100c), [0x1d, 0x15])
  assert.throws(() => combination('ctrl+a', 0x10409), /keyboard layout/)
  for (const wrong of ['', 'ctrl+', 'a+b', 'ctrl+ctrl', 'constructor', 'hello'])
    assert.throws(() => combination(wrong), /Unknown key/)

  assert.throws(() => check('desktop_type', { text: 'a\x1b' }), /4000/)
  assert.throws(() => check('desktop_click', { x: -1, y: 2, target: 'a' }), /Coordinates/)
  assert.throws(() => check('desktop_scroll', { x: 1, y: 1, direction: 'constructor' }), /direction/)
  assert.throws(() => check('desktop_screenshot', { x: 1, y: 1 }), /An area needs/)
})

test('Pictures a tool returns stay out of the timeline', () => {
  const result = { content: [{ type: 'image', data: 'A'.repeat(5000) }], data: 'short' }
  assert.equal(clip(result), '{"content":[{"type":"image","data":"[picture]"}],"data":"short"}')
})

test('A chat looks at a desktop and uses it with permission', { timeout: 30000 }, async (t) => {
  const { root, id, servers, agent, asks, state, chats, reply, allow } = await setup(t)
  const { use, close } = reply()
  assert.match((await use('list_resources', { resource: undefined })).text, /"protocol":"rdp"/)
  assert.match((await use('terminal_run', { command: 'ls' })).text, /remote desktop/)
  assert.match((await use('ssh_read_file', { path: '/a' })).text, /remote desktop/)
  const click = { x: 0, y: 0, target: 'Corner' }
  assert.match((await use('desktop_click', click)).text, /Take a picture first/)
  assert.equal(asks.length, 0, 'What cannot work is not asked')

  assert.ok((await use('desktop_screenshot')).failed)
  assert.equal(asks[0].title, 'Look at Orbit?')
  assert.deepEqual(state.chats, [{ thread: 'chat', state: 'asking', spot: null }])
  assert.deepEqual(await chats(), [], 'a refused chat leaves nothing behind')

  await allow('read')
  const first = await use('desktop_screenshot')
  assert.equal(first.image.mimeType, 'image/jpeg')
  const { width, height } = await measure(first)
  assert.deepEqual([width, height], [800, 600])
  assert.match(first.text, /800x600/)
  assert.equal(asks.length, 1)
  assert.equal((await chats())[0].state, 'looking')
  const part = await use('desktop_screenshot', { x: 100, y: 50, width: 200, height: 100 })
  assert.equal((await measure(part)).width, 200)
  assert.match(part.text, /whole 800x600/)

  // Seeing does not include using, and the person sees where.
  assert.ok((await use('desktop_click', click)).failed)
  assert.equal(asks[1].command, 'Corner (0, 0)')
  assert.deepEqual(state.chats, [{ thread: 'chat', state: 'asking', spot: { x: 0, y: 0 } }])
  state.answer = 'once'
  const typed = await use('desktop_type', { text: 'mañana ✓\nnext' })
  assert.equal(asks[2].command, 'mañana ✓\nnext')
  assert.ok(!typed.failed && typed.image.data !== first.image.data, typed.text)
  assert.equal((await chats())[0].state, 'using')

  await allow('write')
  const clicked = await use('desktop_click', { x: 50, y: 46, target: 'Reports' })
  assert.notEqual(clicked.image.data, typed.image.data)
  const dragged = await use('desktop_drag', { x: 300, y: 105, to_x: 340, to_y: 200, target: 'Notes' })
  assert.notEqual(dragged.image.data, clicked.image.data)
  assert.ok(!(await use('desktop_key', { keys: 'backspace', count: 3 })).failed)
  assert.ok(!(await use('desktop_scroll', { x: 9, y: 9, direction: 'down' })).failed)
  assert.equal(asks.length, 3)

  const kept = await use('desktop_screenshot', { save: true })
  const file = /!\[Desktop\]\((.+)\)/.exec(kept.text)[1]
  assert.equal((await sharp(file).metadata()).format, 'png')
  assert.ok(path.resolve(file).startsWith(path.join(root, 'captures')))

  // Another chat waits, and the end of the reply leaves the desktop free.
  await allow('write', 'other')
  const other = reply('other', 'second')
  assert.match((await other.use('desktop_type', { text: 'a' })).text, /Another chat/)
  close()
  assert.deepEqual(await chats(), [])
  assert.ok(!(await other.use('desktop_type', { text: 'a' })).failed)

  const next = reply('chat', 'third')
  const view = servers.desktop(id, () => {})
  view.take({ size: { width: 640, height: 480, scale: 100 } })
  await wait(400)
  other.close()
  assert.match((await next.use('desktop_click', click)).text, /changed its size/)

  await agent.grants('revoke', { thread: 'chat', kind: 'servers', resource: id })
  state.answer = 'deny'
  assert.ok((await next.use('desktop_screenshot')).failed)
  const audit = fs.readFileSync(path.join(root, 'resource-audit.jsonl'), 'utf8')
  assert.match(audit, /desktop_type/)
  assert.doesNotMatch(audit, /mañana|Corner|Reports/)
})

test('The person takes a desktop back by using it', { timeout: 30000 }, async (t) => {
  const { id, servers, chats, reply, allow, state, asks } = await setup(t)
  await allow('write')
  const view = servers.desktop(id, () => {})
  const press = () =>
    view.take({
      input: [
        ['key', 0x1e, true],
        ['key', 0x1e, false]
      ]
    })
  press()
  await wait(100)
  const { use, close } = reply()
  assert.match((await use('desktop_type', { text: 'a' })).text, /using this desktop now/)
  assert.ok(!(await use('desktop_screenshot')).failed)
  await wait(3000)

  const long = use('desktop_type', { text: 'x'.repeat(4000) })
  await wait(400)
  view.take({ input: [['move', 5, 5]] })
  await wait(400)
  assert.equal((await chats())[0].state, 'using', 'passing over it stops nothing')
  press()
  assert.match((await long).text, /took over/)
  assert.deepEqual(await chats(), [{ thread: 'chat', state: 'stopped', spot: null }])
  for (const name of ['desktop_screenshot', 'desktop_type'])
    assert.match((await use(name, name === 'desktop_type' ? { text: 'a' } : {})).text, /took over/)
  close()

  // The next reply may go on. An approval says that the person is ready.
  await allow('read')
  state.answer = 'once'
  press()
  await wait(100)
  const next = reply('chat', 'second')
  assert.ok(!(await next.use('desktop_type', { text: 'a' })).failed)
  assert.equal(asks.length, 1)
  await servers('takeover', { id })
  assert.match((await next.use('desktop_screenshot')).text, /took over/)

  const last = reply('chat', 'third')
  const waiting = last.use('desktop_screenshot', { wait: 20 })
  await wait(200)
  await servers('disconnect', { id })
  assert.ok((await waiting).failed)
})

test('Desktop tools need a desktop', async (t) => {
  const { servers, allow, reply, agent } = await setup(t)
  const demo = await startDemoServer()
  t.after(demo.close)
  const shell = await servers.seed(
    { name: 'Shell', host: demo.host, port: demo.port, username: demo.username, auth: 'password' },
    demo.password,
    demo.fingerprint
  )
  await servers('connect', { id: shell.id })
  await allow('read')
  await agent.grants('set', { thread: 'chat', kind: 'servers', resource: shell.id, level: 'write' })
  const { text } = await reply().use('desktop_screenshot', { resource: shell.id })
  assert.match(text, /not a remote desktop/)
})
