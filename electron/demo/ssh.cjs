const { Server, utils } = require('ssh2')
const { once } = require('node:events')
const { randomUUID, createHash } = require('node:crypto')
const path = require('node:path').posix

function sftp(s, tree) {
  const handles = new Map()
  const full = (p) => path.resolve('/home/orbit', p)
  const attrs = (p) => ({
    mode: tree.get(p) === null ? 0o40755 : 0o100644,
    size: tree.get(p)?.length || 0,
    uid: 1000,
    gid: 1000,
    atime: 1700000000,
    mtime: 1700000000
  })
  const entry = (p, name = path.basename(p)) => ({ filename: name, longname: name, attrs: attrs(p) })
  const status = (id, n = 0) => s.status(id, n)
  function handle(id, p) {
    const key = randomUUID()
    handles.set(key, { p })
    s.handle(id, Buffer.from(key))
  }
  s.on('error', () => {})
  s.on('REALPATH', (id, p) => s.name(id, [entry(full(p), full(p))]))
  for (const event of ['STAT', 'LSTAT'])
    s.on(event, (id, p) => (tree.has(full(p)) ? s.attrs(id, attrs(full(p))) : status(id, 2)))
  s.on('OPENDIR', (id, p) => (tree.get(full(p)) === null ? handle(id, full(p)) : status(id, 2)))
  s.on('READDIR', (id, h) => {
    const dir = handles.get(String(h))
    if (!dir || dir.done) return status(id, 1)
    dir.done = true
    const entries = [...tree.keys()]
      .filter((p) => p !== dir.p && path.dirname(p) === dir.p)
      .map((p) => entry(p))
    if (entries.length) s.name(id, entries)
    else status(id, 1)
  })
  s.on('OPEN', (id, p, flags) => {
    p = full(p)
    if (
      (!tree.has(p) && !(flags & 8)) ||
      (tree.has(p) && flags & 32) ||
      tree.get(p) === null ||
      tree.get(path.dirname(p)) !== null
    )
      return status(id, 4)
    if (!tree.has(p) || flags & 16) tree.set(p, Buffer.alloc(0))
    handle(id, p)
  })
  s.on('FSTAT', (id, h) =>
    handles.has(String(h)) ? s.attrs(id, attrs(handles.get(String(h)).p)) : status(id, 4)
  )
  s.on('READ', (id, h, offset, length) => {
    const data = tree.get(handles.get(String(h))?.p)
    if (!data || offset >= data.length) return status(id, 1)
    s.data(id, data.subarray(offset, offset + length))
  })
  s.on('WRITE', (id, h, offset, chunk) => {
    const p = handles.get(String(h))?.p,
      old = tree.get(p)
    if (!old || offset + chunk.length > 64 * 1024 * 1024) return status(id, 4)
    const next = offset + chunk.length <= old.length ? old : Buffer.alloc(offset + chunk.length)
    if (next !== old) old.copy(next)
    chunk.copy(next, offset)
    tree.set(p, next)
    status(id)
  })
  s.on('CLOSE', (id, h) => {
    handles.delete(String(h))
    status(id)
  })
  s.on('MKDIR', (id, p) => {
    p = full(p)
    if (tree.has(p) || tree.get(path.dirname(p)) !== null) return status(id, 4)
    tree.set(p, null)
    status(id)
  })
  for (const event of ['REMOVE', 'RMDIR'])
    s.on(event, (id, p) => {
      p = full(p)
      if (!tree.has(p) || p === '/' || [...tree.keys()].some((k) => k.startsWith(p + '/')))
        return status(id, 4)
      tree.delete(p)
      status(id)
    })
  s.on('RENAME', (id, p, to) => {
    p = full(p)
    to = full(to)
    if (!tree.has(p) || tree.has(to) || tree.get(path.dirname(to)) !== null || to.startsWith(p + '/'))
      return status(id, 4)
    for (const [key, value] of [...tree])
      if (key === p || key.startsWith(p + '/')) {
        tree.set(to + key.slice(p.length), value)
        tree.delete(key)
      }
    status(id)
  })
}

const motd = `Welcome to Orbit Linux 24.04.4 LTS (simulated host)

 * Documentation:  https://help.example.com
 * Support:        https://example.com/support

 System information as of ${new Date().toUTCString()}

  System load:  0.42               Processes:             142
  Usage of /:   37.0% of 80GB      Users logged in:       1
  Memory usage: 41%                IPv4 address for ens5: 10.20.0.14
  Swap usage:   0%

Expanded Security Maintenance for Applications is not enabled.

3 updates can be applied immediately.
Type help for the commands this host understands.

Last login: Tue Dec 29 21:15:22 2026 from 10.20.0.7
`
function shell(stream, tree, command, live, greeting = '') {
  const interactive = command === undefined
  let line = '',
    timer,
    cwd = '/home/orbit'
  const prompt = () => stream.write('orbit@edge:' + cwd + '$ ')
  const stop = () => {
    clearInterval(timer)
    timer = null
  }
  const finish = (code) => {
    stream.exit(code)
    stream.end()
  }
  live.add(stop)
  const dispose = () => {
    stop()
    live.delete(stop)
  }
  stream.on('close', dispose).on('end', dispose).on('error', dispose)
  function run(input) {
    const [cmd, ...args] = input.trim().split(/\s+/)
    const p = path.resolve(cwd, args.filter((a) => !a.startsWith('-')).at(-1) || '.')
    let output = '',
      code = 0
    switch (cmd) {
      case '':
        break
      case 'help':
        output = 'ls cd pwd cat tail -f /var/log/api.log df uptime top systemctl status exit'
        break
      case 'pwd':
        output = cwd
        break
      case 'cd':
        if (tree.get(p) === null) cwd = p
        else output = 'Directory not found'
        break
      case 'ls':
        output = [...tree.keys()]
          .filter((k) => k !== p && path.dirname(k) === p)
          .map((k) => path.basename(k) + (tree.get(k) === null ? '/' : ''))
          .join('  ')
        break
      case 'cat':
      case 'tail': {
        const file = tree.get(p)
        if (!file) {
          output = 'File not found'
          code = 1
          break
        }
        output =
          cmd === 'cat' ? file.toString() : file.toString().trimEnd().split('\n').slice(-10).join('\n')
        if (cmd === 'tail' && args.includes('-f')) {
          let last = output.split('\n').at(-1)
          timer = setInterval(() => {
            const next = tree.get(p)?.toString().trimEnd().split('\n').at(-1)
            if (next && next !== last) {
              stream.write(next + '\r\n')
              last = next
            }
          }, 500)
        }
        break
      }
      case 'df':
        output =
          'Filesystem      Size  Used Avail Use% Mounted on\n/dev/vda1        80G   29G   51G  37% /'
        break
      case 'uptime':
        output = 'up 42 days, 08:17,  2 users,  load average: 0.42, 0.36, 0.33'
        break
      case 'top':
        output =
          'PID   USER      CPU%  MEM%  COMMAND\n219   orbit     14.1   8.4  orders-api\n331   orbit      3.8   6.2  delivery-worker'
        break
      case 'systemctl':
        output =
          'orders-api.service - Orbit Orders API\n  Active: active (running) since 08:10 UTC\n  Main PID: 219'
        break
      case 'echo':
        output = args.join(' ')
        break
      case 'whoami':
        output = 'orbit'
        break
      case 'exit':
        return finish(0)
      default:
        output = 'Demo shell: type help for supported commands.'
        code = 127
    }
    if (output) stream.write(output.replaceAll('\n', '\r\n') + '\r\n')
    if (!timer) {
      if (interactive) prompt()
      else finish(code)
    }
  }
  if (!interactive) return run(command)
  if (greeting) stream.write(greeting.replaceAll('\n', '\r\n'))
  prompt()
  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    for (const c of chunk) {
      if (c === '\x03') {
        stop()
        line = ''
        stream.write('^C\r\n')
        prompt()
      } else if (timer) continue
      else if (c === '\r' || c === '\n') {
        stream.write('\r\n')
        run(line)
        line = ''
      } else if (c === '\x7f' || c === '\b') {
        if (line) {
          line = line.slice(0, -1)
          stream.write('\b \b')
        }
      } else if (c >= ' ' && line.length < 4096) {
        line += c
        stream.write(c)
      }
    }
  })
}

async function startDemoServer({ keyboard = false } = {}) {
  const tree = new Map(
    ['/', '/home', '/home/orbit', '/var', '/var/log', '/tmp', '/etc'].map((p) => [p, null])
  )
  tree.set(
    '/home/orbit/README.txt',
    Buffer.from('Orbit commerce sandbox\nTry tail -f /var/log/api.log\n')
  )
  tree.set('/etc/orbit.conf', Buffer.from('workers=4\nregion=lab\n'))
  const logs = []
  let n = 0
  function tick() {
    logs.push(
      new Date().toISOString() +
        ' ' +
        (++n % 9 ? 'INFO' : 'WARN') +
        ' GET /orders/' +
        (1400 + n) +
        ' ' +
        (n % 9 ? '200 32ms' : '504 5000ms')
    )
    if (logs.length > 200) logs.shift()
    tree.set('/var/log/api.log', Buffer.from(logs.join('\n') + '\n'))
  }
  for (let i = 0; i < 24; i++) tick()
  const key = utils.generateKeyPairSync('ed25519').private
  const fingerprint =
    'SHA256:' +
    createHash('sha256').update(utils.parseKey(key).getPublicSSH()).digest('base64').replace(/=+$/, '')
  const password = randomUUID(),
    clients = new Set()
  const server = new Server({ hostKeys: [key] }, (client) => {
    const live = new Set()
    client.on('close', () => {
      for (const stop of live) stop()
    })
    clients.add(client)
    client.on('error', () => {}).on('close', () => clients.delete(client))
    client.on('authentication', (ctx) => {
      if (ctx.username === 'orbit') {
        if (keyboard && ctx.method === 'keyboard-interactive')
          return ctx.prompt([{ prompt: 'Password: ', echo: false }], (answers) =>
            answers[0] === password ? ctx.accept() : ctx.reject()
          )
        if (!keyboard && ctx.method === 'password' && ctx.password === password) return ctx.accept()
      }
      ctx.reject([keyboard ? 'keyboard-interactive' : 'password'])
    })
    // Like sshd, only the first shell of a connection prints the login text.
    let greeted = false
    client.on('ready', () =>
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (yes) => yes?.()).on('window-change', (yes) => yes?.())
        session.on('shell', (yes) => {
          shell(yes(), tree, undefined, live, greeted ? '' : motd)
          greeted = true
        })
        session.on('exec', (yes, no, info) => shell(yes(), tree, info.command, live))
        session.on('sftp', (yes) => sftp(yes(), tree))
      })
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const timer = setInterval(tick, 1000)
  return {
    host: '127.0.0.1',
    port: server.address().port,
    username: 'orbit',
    password,
    fingerprint,
    close() {
      clearInterval(timer)
      for (const client of clients) client.end()
      return new Promise((resolve) => server.close(resolve))
    }
  }
}
module.exports = { startDemoServer }
