import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { once } from 'node:events'
import { createServer } from 'node:http'
import ssh2 from 'ssh2'
import { startDemoServer } from '../electron/demo/ssh.cjs'
import { parseConfig } from '../electron/servers/profiles.cjs'
import { removeTree } from '../electron/servers/files.cjs'
import media from '../electron/media.cjs'
import servers from '../electron/servers/index.cjs'

const { Server, utils } = ssh2
const base = { host: '127.0.0.1', name: 'Local fixture', username: 'tester', auth: 'agent', port: 22 }
function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'server-check-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}
test('Profile boundaries and disconnected access', async (t) => {
  const root = workspace(t)
  const call = servers.createServers(root)
  for (const invalid of [
    { host: 'file:///tmp' },
    { port: 0 },
    { auth: 'unsupported' },
    { username: 'a\nb' }
  ])
    await assert.rejects(call('save', { ...base, ...invalid }))
  const { id } = await call('save', { ...base, password: 'fake', privateKey: 'fake' })
  assert.ok(!fs.readFileSync(path.join(root, 'servers.json'), 'utf8').includes('fake'))
  assert.equal((await servers.createServers(root)('list'))[0].id, id)
  await assert.rejects(call('logs', { id, path: '/var/log/api.log' }))
  await call('remove', { id })
  await assert.rejects(call('connect', { id }))
})

test(
  'Loopback SSH trust, terminal, SFTP logs, port forwarding and key mismatch',
  { timeout: 20000 },
  async (t) => {
    const root = workspace(t)
    const hostKey = utils.generateKeyPairSync('ed25519').private
    const accountKey = utils.generateKeyPairSync('ed25519', {
      cipher: 'aes256-cbc',
      passphrase: 'synthetic'
    })
    const publicKey = utils.parseKey(accountKey.public)
    const keyPath = path.join(root, 'identity')
    fs.writeFileSync(keyPath, accountKey.private)
    const source = path.join(root, 'upload.txt')
    const destination = path.join(root, 'download.txt')
    fs.writeFileSync(source, 'test transfer')
    let uploaded = null
    const bytes = Buffer.from('A'.repeat(40000) + 'end')
    const fixture = new Server({ hostKeys: [hostKey] }, (connection) => {
      connection.on('error', () => {})
      connection.on('authentication', (ctx) => {
        if (
          ctx.method === 'publickey' &&
          publicKey.getPublicSSH().equals(ctx.key.data) &&
          (!ctx.signature || publicKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true)
        )
          ctx.accept()
        else ctx.reject(['publickey'])
      })
      connection.on('ready', () => {
        connection.on('tcpip', (accept, reject, info) => {
          if (info.destIP === '127.0.0.1' && info.destPort === fixture.address().port) {
            const stream = accept(),
              socket = net.connect(info.destPort, info.destIP)
            stream.on('close', () => socket.destroy()).on('error', () => socket.destroy())
            socket.on('error', () => stream.destroy()).on('close', () => stream.destroy())
            stream.pipe(socket).pipe(stream)
            return
          }
          if (info.destIP !== 'localhost' || info.destPort !== 1234) return reject()
          const stream = accept()
          stream.on('error', () => {})
          stream.on('data', (chunk) => stream.write(chunk))
        })
        connection.on('session', (accept) => {
          const session = accept()
          session.on('pty', (allow) => allow())
          session.on('shell', (allow) => {
            const shell = allow()
            shell.on('error', () => {})
            shell.on('data', (chunk) => shell.write(chunk))
          })
          session.on('sftp', (allow) => {
            const s = allow()
            s.on('error', () => {})
            s.on('REALPATH', (rid, file) => s.name(rid, [{ filename: file, attrs: {} }]))
            s.on('LSTAT', (rid, file) =>
              s.attrs(rid, { mode: file.includes('link') ? 0o120777 : 0o100644, size: bytes.length })
            )
            s.on('OPEN', (rid) => s.handle(rid, Buffer.from('handle')))
            s.on('WRITE', (rid, handle, offset, data) => {
              uploaded = data.toString()
              s.status(rid, 0)
            })
            s.on('OPENDIR', (rid) => s.handle(rid, Buffer.from('dir')))
            let listed = false
            s.on('READDIR', (rid) => {
              if (listed) return s.status(rid, 1)
              listed = true
              s.name(rid, [
                {
                  filename: 'api.log',
                  longname: 'api.log',
                  attrs: { mode: 0o100644, size: bytes.length }
                }
              ])
            })
            s.on('READ', (rid, handle, offset, length) =>
              offset >= bytes.length
                ? s.status(rid, 1)
                : s.data(rid, bytes.subarray(offset, offset + length))
            )
            s.on('CLOSE', (rid) => s.status(rid, 0))
          })
        })
      })
    })
    fixture.listen(0, '127.0.0.1')
    await once(fixture, 'listening')
    let response = 0,
      asked = 0
    let confirmation
    const options = {
      vault: { get: async () => 'synthetic', forget: async () => {} },
      ui: {
        pick: async ({ kind, title }) =>
          kind === 'save' ? destination : title.startsWith('Upload') ? source : keyPath,
        confirm: async ({ title, detail }) => {
          confirmation = detail
          if (title.startsWith('Upload')) return true
          asked++
          return response === 1
        }
      }
    }
    const call = servers.createServers(root, options)
    t.after(() => {
      call.close()
      fixture.close()
    })
    const { id } = await call('save', { ...base, auth: 'key', port: fixture.address().port })
    await assert.rejects(call('connect', { id }), /rejected/)
    response = 1
    await call('connect', { id })
    const [profile] = await call('list')
    assert.ok(profile.fingerprint.startsWith('SHA256:'))
    assert.ok(profile.connected)
    await call('input', { id, text: 'hello' })
    let output = ''
    for (let i = 0; i < 30 && !output; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      output = (await call('attach', { id })).output
    }
    assert.equal(output, 'hello')
    const text = await call('logs', { id, path: '/var/log/api.log' })
    assert.equal(text.length, 32768)
    assert.ok(text.endsWith('end'))
    assert.equal((await call('files', { id, path: '/var/log' })).entries[0].name, 'api.log')
    assert.ok(await call('upload', { id, path: '/tmp' }))
    assert.equal(uploaded, 'test transfer')
    assert.ok(await call('download', { id, path: '/var/log/api.log' }))
    assert.deepEqual(fs.readFileSync(destination), bytes)
    await assert.rejects(call('download', { id, path: '/var/log/api.log' }))
    for (const file of [
      '/var/log/link.log',
      '/etc/passwd',
      '/var/log/../x.log',
      '/var/log/file.log; whoami'
    ])
      await assert.rejects(call('logs', { id, path: file }))
    const tunnel = await call('tunnel', {
      id,
      target: 'localhost',
      remotePort: 1234,
      localPort: 0,
      save: true
    })
    const socket = net.connect(tunnel.localPort, '127.0.0.1')
    await once(socket, 'connect')
    socket.write('ping')
    assert.equal((await once(socket, 'data'))[0].toString(), 'ping')
    socket.destroy()
    await call('untunnel', { id, tunnelId: tunnel.id })
    await call('disconnect', { id })
    await call('connect', { id })
    assert.equal(asked, 2)
    assert.notEqual((await call('list'))[0].sessionId, profile.sessionId)
    await call('disconnect', { id })
    assert.equal((await call('list'))[0].forwards.length, 1)
    const target = await call('save', {
      ...base,
      name: 'Through jump',
      auth: 'key',
      jumpId: id,
      port: fixture.address().port
    })
    await call('test', { id: target.id })
    await assert.rejects(call('save', { id, jumpId: target.id }), /Circular/)
    const auto = await call.forward(id, 'localhost', 1234)
    const local = net.connect(auto.port, '127.0.0.1')
    await once(local, 'connect')
    local.write('auto')
    assert.equal((await once(local, 'data'))[0].toString(), 'auto')
    auto.close()
    await once(local, 'close')
    const store = path.join(root, 'servers.json')
    const entries = JSON.parse(fs.readFileSync(store))
    entries[0].fingerprint = 'SHA256:' + 'x'.repeat(43)
    fs.writeFileSync(store, JSON.stringify(entries))
    const next = servers.createServers(root, options)
    t.after(() => next.close())
    await assert.rejects(next('trust', { id }), /Connect again/)
    await assert.rejects(next('connect', { id }), /changed/)
    response = 0
    assert.equal(await next('trust', { id }), false)
    assert.ok(
      confirmation.includes(entries[0].fingerprint) && confirmation.includes(profile.fingerprint)
    )
    assert.equal((await next('list'))[0].fingerprint, entries[0].fingerprint)
    const original = options.ui.confirm
    options.ui.confirm = async () => {
      await next('save', { id, name: 'Renamed' })
      return true
    }
    await assert.rejects(next('trust', { id }), /changed/)
    options.ui.confirm = original
    response = 1
    assert.ok(await next('trust', { id }))
    await next('connect', { id })
    assert.equal((await next('list'))[0].fingerprint, profile.fingerprint)
    await assert.rejects(next('trust', { id }), /Connect again/)
    await next('save', { id, keyPath })
    options.ui.pick = async () => assert.fail('Stored key path should bypass picker')
    await next('connect', { id })
    assert.equal((await next('list'))[0].keyPath, keyPath)
    fs.writeFileSync(keyPath, 'invalid')
    await assert.rejects(next('test', { id }), /Invalid private key/)
  }
)

test(
  'Draft authentication, identity, binary transfer and recursive deletion',
  { timeout: 20000 },
  async (t) => {
    const root = workspace(t)
    const demo = await startDemoServer()
    const profile = { ...base, port: demo.port, username: demo.username, auth: 'password' }
    let allow = true,
      detail,
      suggested
    const events = [],
      kept = []
    const local = path.join(root, 'saved.bin')
    const call = servers.createServers(root, {
      vault: {
        temporary: async () => demo.password,
        get: async () => demo.password,
        put: async (key, { secret, remember }) => kept.push([key, secret, remember])
      },
      ui: {
        confirm: async (request) => {
          detail = request.detail
          return allow
        },
        pick: async (request) => {
          suggested = request.name
          return local
        }
      },
      push: (frame) => events.push(frame)
    })
    let closed = false
    t.after(async () => {
      call.close()
      if (!closed) await demo.close()
    })
    await call('test', { profile })
    await assert.rejects(
      call('test', { profile: { ...profile, username: 'wrong' } }),
      /sign-in refused/
    )
    assert.deepEqual(await call('list'), [])
    assert.ok(!fs.existsSync(path.join(root, 'servers.json')))
    await assert.rejects(
      call('test', { profile, credential: { secret: 'mistyped', remember: false } }),
      /sign-in refused/
    )
    const { id } = await call('save', {
      ...profile,
      credential: { secret: demo.password, remember: true }
    })
    assert.deepEqual(kept, [[id, demo.password, true]])
    assert.ok(!fs.readFileSync(path.join(root, 'servers.json'), 'utf8').includes(demo.password))
    await call('connect', { id })
    const [before] = await call('list')
    const edited = await call('save', {
      id,
      name: 'New name',
      folder: 'Test',
      tags: ['one'],
      environment: 'dev'
    })
    assert.equal(edited.sessionId, before.sessionId)
    assert.deepEqual(edited.terminals, before.terminals)
    for (const path of ['/tmp/a', '/tmp/a/b']) await call('mkdir', { id, path })
    const bytes = Buffer.alloc(80000, 255)
    bytes[0] = 0
    const upload = {
      id,
      path: '/tmp/a/b',
      name: 'test.bin',
      data: bytes.toString('base64'),
      requestId: 'drop'
    }
    for (const invalid of [{ name: '../escape' }, { data: 'bad=' }, { data: 'A'.repeat(5592412) }])
      await assert.rejects(call('upload', { ...upload, ...invalid }))
    assert.ok(await call('upload', upload))
    const progress = events.filter((e) => e.event === 'server-transfer' && e.requestId === 'drop')
    assert.equal(progress[0].bytes, 0)
    assert.equal(progress.at(-1).bytes, bytes.length)
    await assert.rejects(call('upload', upload))
    const [file] = (await call('files', { id, path: upload.path })).entries
    assert.equal(file.modified, 1700000000000)
    assert.equal(file.mode, 0o100644)
    assert.equal(file.symlink, false)
    await call('download', { id, path: '/tmp/a/b/test.bin' })
    assert.equal(suggested, 'test.bin')
    assert.deepEqual(fs.readFileSync(local), bytes)
    allow = false
    assert.equal(await call('delete', { id, path: '/tmp/a' }), false)
    assert.ok(detail.includes('New name') && detail.includes('/tmp/a'))
    allow = true
    assert.ok(await call('delete', { id, path: '/tmp/a' }))
    assert.deepEqual((await call('files', { id, path: '/tmp' })).entries, [])
    await call('disconnect', { id })
    await demo.close()
    closed = true
    await assert.rejects(call('connect', { id }), /unreachable/)
  }
)

test('Import expands home paths and deletion unlinks symlinks without listing targets', async () => {
  const [row] = parseConfig('Host fixture\n IdentityFile "~/.ssh/test key"', 'guest')
  assert.equal(row.keyPath, path.join(os.homedir(), '.ssh', 'test key'))
  const deleted = []
  const sftp = {
    realpath: (p, done) => done(null, p === '/alias' ? '/outside' : p),
    lstat: (p, done) => done(null, { isDirectory: () => p === '/tree' }),
    readdir: (p, done) => {
      assert.equal(p, '/tree')
      done(null, [{ filename: 'link' }])
    },
    unlink: (p, done) => {
      deleted.push(p)
      done(null)
    },
    rmdir: (p, done) => {
      deleted.push(p)
      done(null)
    }
  }
  await removeTree(sftp, '/tree')
  await assert.rejects(removeTree(sftp, '/alias/file'), /alias/)
  assert.deepEqual(deleted, ['/tree/link', '/tree'])
})

test('Every shell of a connection starts with the login text', { timeout: 20000 }, async (t) => {
  const demo = await startDemoServer()
  const call = servers.createServers(workspace(t), {
    ui: { confirm: async () => true },
    vault: { get: () => demo.password, put() {}, forget() {}, close() {} }
  })
  t.after(async () => {
    await call.close?.()
    await demo.close()
  })
  const { id } = await call('save', {
    ...base,
    auth: 'password',
    host: demo.host,
    port: demo.port,
    username: demo.username
  })
  const settled = async (terminalId) => {
    for (let i = 0; i < 100; i++) {
      const { output } = await call('attach', { id, terminalId })
      if (output.endsWith('$ ')) return output
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.fail('The shell printed no prompt.')
  }
  await call('connect', { id })
  const first = (await call('list'))[0].terminals[0].id
  const login = await settled(first)
  assert.match(login, /Last login:/)
  await call('input', { id, terminalId: first, text: 'pwd\r' })
  const second = await call('terminal', { id })
  assert.equal(await settled(second.id), login)
  await call('closeTerminal', { id, terminalId: second.id })
  assert.equal(await settled((await call('terminal', { id })).id), login)
})

test('pictures on a server are served in ranges, and nothing else is', async (t) => {
  const root = workspace(t)
  const demo = await startDemoServer()
  const call = servers.createServers(root, { ui: { confirm: () => true } })
  t.after(async () => {
    call.close()
    await demo.close()
  })
  const { host, port, username, password, fingerprint } = demo
  const { id } = await call.seed(
    { name: 'Demo', host, port, username, auth: 'password' },
    password,
    fingerprint
  )
  const http = createServer((req, res) => media.serve(req, res, () => '', call.open)).listen(
    0,
    '127.0.0.1'
  )
  await once(http, 'listening')
  t.after(() => http.close())
  const get = (file, headers, server = id) =>
    fetch(
      'http://127.0.0.1:' +
        http.address().port +
        '/media?' +
        new URLSearchParams({ server, path: file }),
      { headers }
    )
  assert.equal((await get('/home/orbit/a.png')).status, 404)
  await call('connect', { id })
  const bytes = Buffer.from(Array.from({ length: 200000 }, (_, i) => i % 251))
  await call('upload', { id, path: '/home/orbit', name: 'a.png', data: bytes.toString('base64') })
  const whole = await get('/home/orbit/a.png')
  assert.equal(whole.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), bytes)
  const part = await get('/home/orbit/a.png', { range: 'bytes=70000-70009' })
  assert.equal(part.status, 206)
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(70000, 70010))
  for (const file of [
    '/home/orbit/README.txt',
    '/home/orbit/none.png',
    '/home/orbit/../orbit/a.png',
    'a.png'
  ])
    assert.equal((await get(file)).status, 404, file)
  assert.equal((await get('/home/orbit/a.png', {}, 'unknown')).status, 404)
  assert.equal((await get('/home/orbit/a.png', { 'sec-fetch-site': 'cross-site' })).status, 403)
})
