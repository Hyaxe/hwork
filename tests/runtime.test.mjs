import { names as providerNames } from '../electron/providers/registry.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { get } from 'node:http'
import WebSocket from 'ws'
import { startServer } from '../server/http.cjs'
import { createUI } from '../server/ui.cjs'
import { createRuntime } from '../server/runtime.cjs'

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-transport-'))
  const staticRoot = join(root, 'build')
  mkdirSync(staticRoot)
  writeFileSync(join(staticRoot, 'index.html'), '<html>synthetic</html>')
  const instances = []
  t.after(async () => {
    for (const server of instances) await server.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  const start = async () => {
    const server = await startServer({ root, demo: true, staticRoot })
    instances.push(server)
    return server
  }
  return { root, start }
}
async function login(server) {
  const response = await fetch(server.url, { redirect: 'manual' })
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/')
  const cookie = response.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly; SameSite=Strict/)
  return cookie.split(';')[0]
}
function open(server, headers, address = '/ws') {
  return new WebSocket(server.origin.replace('http', 'ws') + address, { headers })
}
test('launch exchange, loopback Host, Origin and cookie checks for HTTP and upgrades', async (t) => {
  const { start } = setup(t)
  const server = await start()
  const cookie = await login(server)
  const headers = { cookie, origin: server.origin }
  const reply = await fetch(server.origin, { headers })
  assert.equal(await reply.text(), '<html>synthetic</html>')
  assert.match(reply.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  for (const invalid of [
    { cookie: 'wrong' },
    { origin: 'http://example.invalid' },
    { host: 'attacker.invalid' }
  ]) {
    const bad = { ...headers, ...invalid }
    const [res] = await once(get(server.origin, { headers: bad }), 'response')
    res.resume()
    assert.equal(res.statusCode, 403)
    for (const address of ['/ws', '/desktop?server=any'])
      await assert.rejects(once(open(server, bad, address), 'open'), /403/)
  }
  // Signed in, but nothing is connected under that name.
  const desktop = open(server, headers, '/desktop?server=any')
  assert.equal((await once(desktop, 'close'))[0], 4004)
  await assert.rejects(once(open(server, { cookie }), 'open'), /403/)
  assert.equal((await fetch(server.origin)).status, 403)
  assert.equal((await fetch(server.origin + '/?token=no')).status, 403)
})
test('concurrent launches share a profile and recover stale ownership', async (t) => {
  const { root, start } = setup(t)
  const file = join(root, 'runtime.json')
  writeFileSync(file, JSON.stringify({ pid: 2000000000, port: 1, token: 'a'.repeat(64) }))
  const instances = await Promise.all([start(), start()])
  const owner = instances.find((x) => !x.attached)
  const client = instances.find((x) => x.attached)
  assert.equal(client.url, owner.url)
  await client.close()
  await login(owner)
  await owner.close()
  assert.equal(existsSync(file), false)
})
test('real workspace replies, picker replay, push closure, malformed frames and size limits', async (t) => {
  const { root, start } = setup(t)
  const server = await start()
  const headers = { cookie: await login(server), origin: server.origin }
  const socket = open(server, headers)
  await once(socket, 'open')
  const queued = [],
    waiting = []
  socket.on('message', (data) => {
    const message = JSON.parse(data)
    if (waiting.length) waiting.shift()(message)
    else queued.push(message)
  })
  const next = async (test) => {
    for (;;) {
      const item = queued.shift() ?? (await new Promise((resolve) => waiting.push(resolve)))
      if (test(item)) return item
    }
  }
  let serial = 0
  const send = (module, action, payload = {}) => {
    const id = ++serial
    socket.send(JSON.stringify({ id, module, action, payload }))
    return id
  }
  const reply = (id) => next((m) => m.id === id)
  const list = await reply(send('workspace', 'list'))
  assert.ok(list.value.items.length > 1)
  assert.equal((await reply(send('providers', 'catalog'))).value.length, providerNames.length)
  assert.ok((await reply(send('servers', 'list'))).value.length >= 1)
  assert.ok((await reply(send('databases', 'list'))).value.length >= 2)
  const id = list.value.items[0].id
  assert.deepEqual((await reply(send('grants', 'list', { thread: id }))).value, [])
  assert.equal((await fetch(server.origin + '/mcp/unissued')).status, 401)
  const invalidClone = await reply(send('git', 'clone', { url: '', parent: root }))
  assert.equal(invalidClone.ok, false)
  assert.doesNotMatch(invalidClone.error, /registered project/)
  const { default: sharp } = await import('sharp')
  for (const format of ['png', 'jpeg', 'webp', 'gif']) {
    const bytes = await sharp({ create: { width: 3, height: 4, channels: 3, background: 'red' } })
      .toFormat(format)
      .toBuffer()
    const result = await reply(
      send('workspace', 'attachments', {
        id,
        op: 'paste',
        data: bytes.toString('base64'),
        type: 'image/' + format
      })
    )
    assert.equal(result.ok, true, result.error)
    assert.equal(result.value.at(-1).height, 4)
  }
  await reply(send('workspace', 'attachments', { id, op: 'clear' }))
  const bad = await reply(
    send('workspace', 'attachments', {
      id,
      op: 'upload',
      data: Buffer.from('text').toString('base64'),
      type: 'image/png'
    })
  )
  assert.equal(bad.ok, false)
  assert.equal((await reply(send('constructor', 'call'))).ok, false)
  const project = send('workspace', 'project')
  const { request } = await next((m) => m.event === 'interaction')
  assert.equal(request.kind, 'folder')
  assert.deepEqual((await reply(send('ui', 'pending'))).value, [request])
  const folder = join(root, 'Parcel API')
  symlinkSync(join(folder, 'src'), join(folder, 'linked'), 'junction')
  const browse = await reply(send('ui', 'browse', { path: folder }))
  assert.ok(browse.value.entries.some((x) => x.name === 'linked' && x.directory))
  assert.ok(browse.value.entries.some((x) => x.name === 'notes.txt'))
  assert.equal((await reply(send('ui', 'resolve', { id: request.id, value: 'relative' }))).ok, false)
  const resolve = send('ui', 'resolve', { id: request.id, value: folder })
  assert.equal((await next((m) => m.event === 'interaction-closed')).id, request.id)
  assert.equal((await reply(resolve)).value, true)
  assert.equal((await reply(project)).ok, true)
  socket.send('[]')
  assert.equal((await once(socket, 'close'))[0], 1008)
  const large = open(server, headers)
  await once(large, 'open')
  large.send('x'.repeat(6 * 1024 * 1024 + 1))
  assert.ok([1009, 1006].includes((await once(large, 'close'))[0]))
})
test('confirm defaults to deny and answers only once', async () => {
  let connected = false
  const events = []
  const ui = createUI(
    (event) => events.push(event),
    () => connected
  )
  assert.equal(await ui.confirm({}), false)
  assert.equal(await ui.pick({ kind: 'file' }), null)
  connected = true
  const answer = ui.confirm({ title: 'Proceed?' })
  const { id } = events[0].request
  await assert.rejects(ui.invoke('resolve', { id, value: 'yes' }))
  assert.equal(await ui.invoke('resolve', { id, value: true }), true)
  assert.equal(await answer, true)
  assert.equal(await ui.invoke('resolve', { id, value: false }), false)
  const second = ui.confirm({})
  ui.close()
  assert.equal(await second, false)
})

test('a password interaction shares its label, never its answer', async () => {
  const frames = []
  const ui = createUI(
    (frame) => frames.push(frame),
    () => true
  )
  const answer = ui.password({ title: 'Sign in', detail: 'Password for test @ localhost' })
  const [request] = await ui.invoke('pending')
  assert.equal(request.type, 'password')
  for (const value of [true, {}, { secret: 'synthetic' }, { secret: 'a\0b', remember: true }])
    await assert.rejects(ui.invoke('resolve', { id: request.id, value }), /^Error: Invalid password\.$/)
  await ui.invoke('resolve', { id: request.id, value: { secret: 'synthetic', remember: true } })
  assert.deepEqual(await answer, { secret: 'synthetic', remember: true })
  assert.ok(!JSON.stringify(frames).includes('synthetic'))
  const controller = new AbortController()
  const dropped = ui.password({ title: 'Sign in', signal: controller.signal })
  controller.abort()
  assert.equal(await dropped, null)
  assert.deepEqual(await ui.invoke('pending'), [])
})
test('only connection forms may carry a password', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-credential-'))
  const runtime = createRuntime({ root, demo: true })
  t.after(async () => {
    await runtime.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  const credential = { secret: 'synthetic', remember: false }
  await assert.rejects(runtime.call('databases', 'run', { credential }), /takes no password/)
  await assert.rejects(runtime.call('workspace', 'send', { credential }), /takes no password/)
  await assert.rejects(runtime.call('servers', 'save', { credential: 'synthetic' }), /Invalid password/)
  await assert.rejects(runtime.call('servers', 'save', { password: 'synthetic' }), /as the credential/)
})

test('media needs the session cookie, stays on this origin and answers ranges', async (t) => {
  const { root, start } = setup(t)
  const server = await start()
  const file = join(root, 'clip.mp4')
  writeFileSync(file, '0123456789')
  writeFileSync(join(root, 'notes.txt'), 'synthetic')
  const cookie = await login(server)
  const url = (path) => server.origin + '/media?' + new URLSearchParams({ thread: '', path })
  const load = (path, headers = {}) => fetch(url(path), { headers: { cookie, ...headers } })
  const whole = await load(file)
  assert.equal(whole.headers.get('content-type'), 'video/mp4')
  assert.match(whole.headers.get('content-security-policy'), /sandbox/)
  assert.equal(await whole.text(), '0123456789')
  const part = await load(file, { range: 'bytes=2-4' })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10')
  assert.equal(await part.text(), '234')
  assert.equal(await (await load(file, { range: 'bytes=-3' })).text(), '789')
  assert.equal((await load(file, { range: 'bytes=20-' })).status, 416)
  assert.equal((await load(join(root, 'notes.txt'))).status, 404)
  assert.equal((await fetch(url(file))).status, 403)
  // Another port of this computer counts as the same site, so its cookie alone proves nothing.
  const [foreign] = await once(
    get(url(file), { headers: { cookie, 'sec-fetch-site': 'same-site' } }),
    'response'
  )
  foreign.resume()
  assert.equal(foreign.statusCode, 403)
})
