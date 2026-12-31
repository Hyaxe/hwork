import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { TLSSocket } from 'node:tls'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { startDemoServer } from '../electron/demo/ssh.cjs'
import { startDemoFtp } from '../electron/demo/ftp.cjs'
import { startDemoDesktop } from '../electron/demo/desktop.cjs'
import { answer, pack, readRequest, unpack } from '../electron/servers/desktop/cleanpath.cjs'
import { createScreen } from '../electron/servers/desktop/screen.cjs'
import { createServers } from '../electron/servers/index.cjs'

/** A self-signed certificate for 127.0.0.1, made here so that no key is stored in the repository. */
function certificate() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const der = (tag, ...parts) => {
    const body = Buffer.concat(parts)
    const size = body.length
    const length = size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 255]
    return Buffer.concat([Buffer.from([tag, ...length]), body])
  }
  const algorithm = der(0x30, Buffer.from('06082a8648ce3d040302', 'hex'))
  const name = der(
    0x30,
    der(0x31, der(0x30, Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from('synthetic'))))
  )
  const time = (text) => der(0x17, Buffer.from(text))
  const body = der(
    0x30,
    der(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    algorithm,
    name,
    der(0x30, time('200101000000Z'), time('491231235959Z')),
    name,
    publicKey.export({ type: 'spki', format: 'der' })
  )
  const signature = der(0x03, Buffer.from([0]), sign('sha256', body, privateKey))
  const cert = der(0x30, body, algorithm, signature)
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64')}\n-----END CERTIFICATE-----\n`
  }
}
function setup(t, { password = 'synthetic', confirm = async () => true, pick, ...options } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'protocol-check-'))
  const asked = []
  const events = []
  const call = createServers(root, {
    vault: { get: async () => password, put: async () => {}, forget: async () => {}, close() {} },
    ui: {
      pick,
      confirm: async (question) => {
        asked.push(question.title)
        return confirm(question)
      }
    },
    push: (event) => events.push(event),
    ...options
  })
  t.after(() => {
    call.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { call, root, asked, events }
}
const row = (service, fields) => ({
  name: 'Fixture',
  host: service.host,
  port: service.port,
  username: service.username,
  auth: 'password',
  ...fields
})
const find = async (call, id) => (await call('list')).find((server) => server.id === id)

test('Profiles keep the fields of their protocol', async (t) => {
  const { call } = setup(t)
  const base = { name: 'x', host: 'example.invalid', port: 22, username: 'me', auth: 'agent' }
  const ssh = await call('save', base)
  assert.equal(ssh.protocol, 'ssh')
  const ftp = await call('save', { ...base, protocol: 'ftp', jumpId: ssh.id })
  assert.deepEqual([ftp.auth, ftp.security, ftp.jumpId], ['password', 'explicit', null])
  const rdp = await call('save', {
    ...base,
    protocol: 'rdp',
    username: 'OFFICE\\me',
    jumpId: ssh.id
  })
  assert.deepEqual([rdp.auth, rdp.security, rdp.jumpId], ['password', null, ssh.id])
  await assert.rejects(call('save', { ...base, protocol: 'telnet' }), /protocol/)
  await assert.rejects(call('save', { ...base, protocol: 'ftp', security: 'maybe' }), /encryption/)
  await assert.rejects(call('save', { ...base, username: 'OFFICE\\me' }), /username/)
  await assert.rejects(call('save', { ...base, jumpId: ftp.id }), /SSH server/)
  await assert.rejects(call('save', { ...ssh, protocol: 'sftp' }), /stay an SSH server/)
  await assert.rejects(call.forward(ftp.id, 'localhost', 5432), /SSH server/)
})

test('An SFTP server has files and no shell', async (t) => {
  const service = await startDemoServer()
  t.after(service.close)
  const { call } = setup(t, { password: service.password })
  const { id } = await call('save', row(service, { protocol: 'sftp' }))
  await call('connect', { id })
  const live = await find(call, id)
  assert.equal(live.connected, true)
  assert.deepEqual(live.terminals, [])
  assert.match(await call('read', { id, path: '/home/orbit/README.txt' }), /Orbit/)
  for (const action of ['terminal', 'exec', 'stats', 'tunnel'])
    await assert.rejects(call(action, { id, command: 'ls' }), /no terminal/)
})

test('FTP browses, edits, transfers and deletes', { timeout: 30000 }, async (t) => {
  const service = await startDemoFtp()
  t.after(service.close)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ftp-files-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const local = path.join(root, 'big.bin')
  const saved = path.join(root, 'saved.bin')
  const bytes = randomBytes(3 * 1024 * 1024 + 7)
  fs.writeFileSync(local, bytes)
  const { call } = setup(t, {
    password: service.password,
    pick: async ({ kind }) => (kind === 'save' ? saved : local)
  })
  const { id } = await call('save', row(service, { protocol: 'ftp', security: 'none' }))
  await call('test', { id })
  await call('connect', { id })

  const top = await call('files', { id })
  assert.equal(top.folder, '/')
  assert.deepEqual(
    top.entries.map((entry) => entry.name),
    ['campaigns', 'exports', 'public', 'README.txt']
  )
  assert.equal(top.entries.at(-1).modified, Date.UTC(2026, 11, 30, 9, 15))
  assert.match(await call('read', { id, path: '/README.txt' }), /pictures/)
  await assert.rejects(call('read', { id, path: '/nothing.txt' }), /No such file/)
  await assert.rejects(call('files', { id, path: '/nothing' }), /No such file/)

  await call('mkdir', { id, path: '/public/new folder' })
  await call('write', { id, path: '/public/new folder/a.txt', text: 'señal', create: true })
  await assert.rejects(call('write', { id, path: '/public/new folder/a.txt', text: 'b', create: true }))
  assert.equal(await call('read', { id, path: '/public/new folder/a.txt' }), 'señal')
  await call('write', { id, path: '/public/new folder/a.txt', text: '' })
  assert.equal(await call('read', { id, path: '/public/new folder/a.txt' }), '')
  await assert.rejects(
    call('rename', { id, path: '/README.txt', to: '/public/index.html' }),
    /Failure/,
    'FTP would replace the other file'
  )
  await call('rename', { id, path: '/README.txt', to: '/public/readme.txt' })

  await call('upload', { id, path: '/public' })
  assert.ok(service.tree.get('/public/big.bin').equals(bytes))
  await assert.rejects(call('upload', { id, path: '/public' }))
  await call('download', { id, path: '/public/big.bin' })
  assert.ok(fs.readFileSync(saved).equals(bytes))

  // A preview stops early, and a player asks for the middle of a file.
  const media = await call.open(id, '/public/big.bin')
  const part = []
  for await (const chunk of media.read({ start: 1000, end: 200999 })) part.push(chunk)
  media.close()
  assert.ok(Buffer.concat(part).equals(bytes.subarray(1000, 201000)))
  assert.equal((await call('files', { id, path: '/public' })).entries.length, 5)

  // This server calls a link to a folder a folder. Its target has to survive.
  service.tree.set('/public/new folder/link', { link: '/exports' })
  assert.equal(await call('delete', { id, path: '/public/new folder' }), true)
  assert.ok(service.tree.has('/exports/orders-2026-12.csv'))
  assert.ok(!service.tree.has('/public/new folder'))

  await assert.rejects(call('terminal', { id }), /no terminal/)
  service.kick()
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal((await call('files', { id, path: '/exports' })).entries.length, 1, 'signs in again')
  await call('disconnect', { id })
  assert.equal((await find(call, id)).connected, false)
  await assert.rejects(call('files', { id }), /Not connected/)
})

test('FTP shares the seats a server allows', { timeout: 30000 }, async (t) => {
  const service = await startDemoFtp({ seats: 1 })
  t.after(service.close)
  const { call } = setup(t, { password: service.password })
  const { id } = await call('save', row(service, { protocol: 'ftp', security: 'none' }))
  await call('connect', { id })
  const lists = await Promise.all(
    ['/', '/public', '/exports', '/campaigns'].map((folder) => call('files', { id, path: folder }))
  )
  assert.deepEqual(
    lists.map((list) => list.entries.length),
    [4, 2, 1, 1]
  )
  // A cut-off download costs a sign-in, not the connection.
  const media = await call.open(id, '/exports/orders-2026-12.csv')
  media.read({ start: 0, end: 10 }).destroy()
  media.close()
  assert.equal((await call('files', { id, path: '/public' })).entries.length, 2)
})

for (const security of ['explicit', 'implicit'])
  test(`FTP over TLS, ${security}: the certificate comes first`, { timeout: 30000 }, async (t) => {
    const secure = { ...certificate(), implicit: security === 'implicit' }
    const service = await startDemoFtp({ secure })
    t.after(() => service.close())
    let trust = false
    const { call, asked } = setup(t, { password: service.password, confirm: async () => trust })
    const { id } = await call('save', row(service, { protocol: 'ftp', security }))
    await assert.rejects(call('connect', { id }), /Certificate rejected/)
    assert.ok(!service.commands.some((name) => /USER|PASS/.test(name)))
    trust = true
    await call('connect', { id })
    assert.match((await find(call, id)).fingerprint, /^SHA256:/)
    assert.match(await call('read', { id, path: '/README.txt' }), /Orbit/)
    await call('write', { id, path: '/new.txt', text: 'over TLS', create: true })
    assert.equal(service.tree.get('/new.txt').toString(), 'over TLS')
    assert.ok(service.commands.includes('PASS*') && !service.commands.includes('PASS'))
    await call('reconnect', { id })
    assert.equal(asked.length, 2, 'a trusted certificate is not asked about again')

    // Another certificate at the same address.
    await call('disconnect', { id })
    const { port } = service
    await service.close()
    const impostor = await startDemoFtp({ secure: { ...certificate(), implicit: secure.implicit } })
    t.after(impostor.close)
    const relay = net.createServer((socket) => {
      const other = net.connect(impostor.port, '127.0.0.1')
      socket.on('error', () => other.destroy()).pipe(other)
      other.on('error', () => socket.destroy()).pipe(socket)
    })
    relay.listen(port, '127.0.0.1')
    await once(relay, 'listening')
    t.after(() => relay.close())
    await assert.rejects(call('connect', { id }), /certificate changed/)
    assert.ok(!impostor.commands.some((name) => /USER|PASS/.test(name)))
    assert.equal(await call('trust', { id }), true)
  })

test('FTP refuses a transfer from another machine, a wrong password and missing TLS', async (t) => {
  const secure = { ...certificate(), data: certificate() }
  const service = await startDemoFtp({ secure })
  const plain = await startDemoFtp()
  t.after(() => Promise.all([service.close(), plain.close()]))
  const { call } = setup(t, { password: service.password })
  const swapped = await call('save', row(service, { protocol: 'ftp' }))
  await call('connect', { id: swapped.id })
  await assert.rejects(call('files', { id: swapped.id }))
  const bare = await call('save', row(plain, { protocol: 'ftp' }))
  await assert.rejects(call('connect', { id: bare.id }), /encryption unavailable/)
  assert.ok(!plain.commands.includes('PASS'), 'never falls back to plain text')
  const wrong = await call('save', row(plain, { protocol: 'ftp', security: 'none' }))
  await assert.rejects(call('connect', { id: wrong.id }), /sign-in refused/)
})

/** Answers the handshake of Remote Desktop, turns on TLS and keeps what comes after. */
async function secureDesktop(t, { protocol = 2 } = {}) {
  const service = { ...certificate(), received: [], host: '127.0.0.1', username: 'ORBIT\\tester' }
  const server = net.createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', () => {
      const reply = Buffer.from('030000130ed000001234000200080000000000', 'hex')
      reply[15] = protocol
      socket.write(reply)
      const secure = new TLSSocket(socket, { isServer: true, key: service.key, cert: service.cert })
      secure.on('error', () => {})
      secure.on('data', (chunk) => {
        service.received.push(chunk)
        secure.destroy()
      })
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  service.port = server.address().port
  return service
}

test('A remote desktop is shown in every window that asks and takes their input', async (t) => {
  const service = await startDemoDesktop()
  t.after(service.close)
  const { call } = setup(t, {
    desktopEngine: path.resolve('electron/demo/desktop-worker.cjs')
  })
  const { id } = await call('save', row(service, { protocol: 'rdp' }))
  await call('test', { id })
  assert.throws(() => call.desktop(id, () => {}), /Not connected/)
  await call('connect', { id, size: { width: 641, height: 480, scale: 100 } })
  assert.equal((await find(call, id)).connected, true)
  for (const action of ['files', 'terminal', 'read'])
    await assert.rejects(call(action, { id, path: '/' }), /no (files|terminal)/)

  const watch = () => {
    const got = []
    let wake = () => {}
    const view = call.desktop(id, (data) => {
      got.push(ArrayBuffer.isView(data) ? Buffer.from(data) : data)
      wake()
    })
    const until = async (check) => {
      for (;;) {
        const found = got.find(check)
        if (found) return found
        await new Promise((resolve) => (wake = resolve))
      }
    }
    return { ...view, got, until }
  }
  const first = watch()
  const second = watch()
  const picture = await first.until(Buffer.isBuffer)
  assert.deepEqual(first.got.find((m) => m.size).size, { width: 640, height: 480 })
  assert.equal(picture.length, 12 + 640 * 480 * 4)
  await second.until(Buffer.isBuffer)
  first.got.length = 0
  first.take({ input: [['key', 0x1e, true], ['key', 'x', true], ['constructor'], null] })
  first.take({ next: true })
  assert.notDeepEqual(await first.until(Buffer.isBuffer), picture)
  first.take({ size: { width: 800, height: 600, scale: 100 } })
  assert.deepEqual((await second.until((m) => m.size?.width === 800)).size, { width: 800, height: 600 })
  first.close()
  await call('disconnect', { id })
  assert.equal((await second.until((m) => m.ended !== undefined)).ended, '')
  assert.equal((await find(call, id)).connected, false)

  const silent = net.createServer((socket) => socket.end('SSH-2.0-other\r\n'))
  silent.listen(0, '127.0.0.1')
  await once(silent, 'listening')
  t.after(() => silent.close())
  const other = await call(
    'save',
    row(silent.address(), { host: '127.0.0.1', username: 'a', protocol: 'rdp' })
  )
  await assert.rejects(call('test', { id: other.id }), /did not answer/)
})

test(
  'The client checks the certificate of a desktop before it signs in',
  { timeout: 60000 },
  async (t) => {
    const service = await secureDesktop(t)
    let agree = false
    const { call, asked } = setup(t, { password: 'sintetico-secreto', confirm: async () => agree })
    const { id } = await call('save', row(service, { protocol: 'rdp' }))
    await assert.rejects(call('connect', { id }), /Certificate rejected/)
    assert.equal(service.received.length, 0, 'nothing is sent to an unknown server')
    assert.equal((await find(call, id)).fingerprint, null)

    agree = true
    await assert.rejects(call('connect', { id }), /connection lost/)
    assert.equal(service.received.length, 1, 'the sign-in begins once the certificate is trusted')
    for (const encoding of ['utf8', 'utf16le'])
      assert.ok(!Buffer.concat(service.received).includes(Buffer.from('sintetico-secreto', encoding)))
    const { fingerprint } = await find(call, id)
    assert.match(fingerprint, /^SHA256:/)

    const questions = asked.length
    Object.assign(service, certificate())
    await assert.rejects(call('connect', { id }), /certificate changed/)
    assert.equal(service.received.length, 1)
    assert.equal(asked.length, questions, 'a changed certificate is refused without asking')
    assert.equal(await call('trust', { id }), true)
    assert.notEqual((await find(call, id)).fingerprint, fingerprint)

    const bare = await secureDesktop(t, { protocol: 0 })
    const old = await call('save', row(bare, { protocol: 'rdp' }))
    await assert.rejects(call('connect', { id: old.id }), /encryption unavailable/)
  }
)

test('A window gets only what changed, and only when it is ready', async () => {
  const sent = []
  const screen = createScreen((id, data) => sent.push([id, data]))
  const turn = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)))
  const areas = (frame) =>
    Array.from({ length: frame.readUInt16LE(2) }, (_, at) =>
      [0, 2, 4, 6].map((place) => frame.readUInt16LE(4 + at * 8 + place))
    )
  screen.resize(100, 50)
  screen.add(1)
  await turn()
  assert.deepEqual(areas(sent[1][1]), [[0, 0, 100, 50]])
  const dot = (value) => new Uint8ClampedArray(4 * 4).fill(value)
  screen.draw(dot(7), 10, 10, 2, 2)
  screen.draw(dot(9), 98, 49, 2, 2)
  screen.draw(dot(9), 200, 0, 2, 2)
  await turn()
  assert.equal(sent.length, 2, 'waits until the last frame is drawn')
  screen.next(1)
  await turn()
  const frame = sent[2][1]
  assert.deepEqual(areas(frame), [
    [10, 10, 2, 2],
    [98, 49, 2, 1]
  ])
  assert.deepEqual([...frame.subarray(20)], [...Array(16).fill(7), ...Array(8).fill(9)])
  for (let at = 0; at < 60; at++) screen.draw(dot(1), at, (at * 7) % 48, 1, 1)
  screen.next(1)
  await turn()
  assert.ok(areas(sent[3][1]).length <= 48)
})

test('The messages between the client and its connection follow RDCleanPath', () => {
  const handshake = randomBytes(43)
  const request = pack(
    0x30,
    pack(0xa0, pack(2, Buffer.from([0x0d, 0x3e]))),
    pack(0xa2, pack(0x0c, Buffer.from('a'.repeat(300)))),
    pack(0xa6, pack(4, handshake))
  )
  assert.equal(readRequest(request.subarray(0, 200)), null)
  assert.deepEqual(readRequest(request), handshake)
  assert.throws(() => readRequest(Buffer.from('GET / HTTP/1.1')), /Invalid/)
  const reply = unpack(answer(handshake, [randomBytes(900), randomBytes(70000)], '127.0.0.1:3389'))
  assert.equal(reply.tag, 0x30)
  const tags = []
  for (let at = 0, item; (item = unpack(reply.body, at)); at = item.end) tags.push(item.tag)
  assert.deepEqual(tags, [0xa0, 0xa6, 0xa7, 0xa9])
})
