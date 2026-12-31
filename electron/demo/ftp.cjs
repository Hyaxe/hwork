const net = require('node:net')
const tls = require('node:tls')
const path = require('node:path').posix
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

/**
 * A loopback FTP server over an in-memory tree, where a folder is null and a link is { link }.
 * `secure` is { key, cert, implicit?, data? }. `data` is another certificate for transfers. `seats` limits sign-ins.
 */
async function startDemoFtp({ secure, seats = Infinity, tree = demoTree() } = {}) {
  const password = randomUUID(),
    username = 'orbit',
    sockets = new Set(),
    commands = []
  let seated = 0
  const track = (socket) => {
    sockets.add(socket)
    socket.on('error', () => socket.destroy()).on('close', () => sockets.delete(socket))
    return socket
  }
  function serve(raw) {
    let socket = track(raw),
      cwd = '/',
      user = '',
      inside = false,
      from = '',
      offset = 0,
      text = '',
      passive = null
    const reply = (line) => socket.write(line + '\r\n')
    const full = (p) => path.resolve(cwd, p || '.')
    /** Opens the waiting data connection and hands it over. */
    async function transfer(run) {
      const waiting = passive
      passive = null
      if (!waiting) return reply('425 Use EPSV first')
      reply('150 Opening data connection')
      let data = await waiting.socket
      waiting.server.close()
      if (socket.encrypted)
        data = track(
          new tls.TLSSocket(data, {
            isServer: true,
            secureContext: tls.createSecureContext(secure.data ?? secure)
          })
        )
      data.once('close', () => (data.gone = true))
      try {
        await run(data)
        reply('226 Transfer complete')
      } catch {
        reply('426 Transfer aborted')
      }
    }
    const send = (body) =>
      transfer(
        (data) =>
          new Promise((resolve, reject) => {
            data.on('error', reject).once('close', resolve)
            data.end(body)
            data.resume()
          })
      )
    const children = (folder) =>
      [...tree.keys()].filter((key) => key !== folder && path.dirname(key) === folder)
    const list = (folder) => {
      const day = new Date(Date.UTC(2026, 11, 30, 9, 15))
      const when = `${months[day.getUTCMonth()]} ${day.getUTCDate()} 09:15`
      return children(folder)
        .map((key) => {
          const node = tree.get(key)
          const kind = node === null ? 'd' : node.link ? 'l' : '-'
          const name = path.basename(key) + (node?.link ? ' -> ' + node.link : '')
          return `${kind}rw-r--r-- 1 orbit orbit ${node?.length ?? 4096} ${when} ${name}\r\n`
        })
        .join('')
    }
    // Links to folders look like folders here, as they do on several real servers.
    const facts = (folder) =>
      children(folder)
        .map((key) => {
          const node = tree.get(key)
          const kind = node === null || node.link ? 'dir' : 'file'
          return `type=${kind};size=${node?.length ?? 0};modify=20261230091500; ${path.basename(key)}\r\n`
        })
        .join('')
    const isFolder = (p) => tree.get(p) === null
    const run = {
      USER: (value) => ((user = value), reply('331 Password required')),
      PASS(value) {
        if (user !== username || value !== password) return reply('530 Login incorrect')
        if (seated >= seats) return reply('421 Too many connections')
        inside = true
        seated++
        raw.once('close', () => seated--)
        reply('230 Welcome')
      },
      AUTH() {
        if (!secure || secure.implicit) return reply('502 Not supported')
        reply('234 Go ahead')
        raw.removeAllListeners('data')
        listen(new tls.TLSSocket(raw, { isServer: true, ...secure }))
      },
      FEAT: () => reply('211-Features\r\n MLST type*;size*;modify*;\r\n REST STREAM\r\n211 End'),
      PWD: () => reply(`257 "${cwd}" is the current directory`),
      CWD(value) {
        const next = full(value)
        if (!isFolder(next)) return reply('550 No such directory')
        cwd = next
        reply('250 OK')
      },
      async EPSV() {
        const server = net.createServer().listen(0, '127.0.0.1')
        passive = { server, socket: once(server, 'connection').then(([data]) => track(data)) }
        await once(server, 'listening')
        reply(`229 Entering Extended Passive Mode (|||${server.address().port}|)`)
      },
      LIST: () => send(list(cwd)),
      MLSD: () => send(facts(cwd)),
      REST: (value) => ((offset = Number(value)), reply('350 Restarting')),
      RETR(value) {
        const node = tree.get(full(value))
        const start = offset
        offset = 0
        if (!Buffer.isBuffer(node)) return reply('550 No such file')
        return send(node.subarray(start))
      },
      STOR(value) {
        const file = full(value)
        if (!isFolder(path.dirname(file)) || isFolder(file)) return reply('553 Not allowed')
        return transfer(async (data) => {
          const parts = []
          for await (const part of data) parts.push(part)
          tree.set(file, Buffer.concat(parts))
        })
      },
      DELE(value) {
        const file = full(value)
        if (!tree.get(file)) return reply('550 No such file')
        tree.delete(file)
        reply('250 Deleted')
      },
      MKD(value) {
        if (tree.has(full(value))) return reply('550 Already exists')
        tree.set(full(value), null)
        reply('257 Created')
      },
      RMD(value) {
        const folder = full(value)
        if (!isFolder(folder) || children(folder).length) return reply('550 Not empty')
        tree.delete(folder)
        reply('250 Removed')
      },
      RNFR: (value) => ((from = full(value)), reply('350 Ready')),
      RNTO(value) {
        const to = full(value)
        for (const [key, node] of [...tree])
          if (key === from || key.startsWith(from + '/')) {
            tree.delete(key)
            tree.set(to + key.slice(from.length), node)
          }
        reply('250 Renamed')
      }
    }
    async function handle(line) {
      const [, name, value = ''] = /^(\w+) ?(.*)$/.exec(line) ?? []
      commands.push(name + (socket.encrypted ? '*' : ''))
      if (name === 'QUIT') return socket.end('221 Bye\r\n')
      if (['OPTS', 'TYPE', 'STRU', 'NOOP', 'PBSZ', 'PROT'].includes(name)) return reply('200 OK')
      if (!Object.hasOwn(run, name)) return reply('502 Not supported')
      if (!inside && !['USER', 'PASS', 'AUTH', 'FEAT'].includes(name)) return reply('530 Sign in first')
      await run[name](name === 'LIST' ? '' : value)
    }
    function listen(next) {
      socket = track(next)
      socket.on('data', (chunk) => {
        text += chunk
        const lines = text.split('\r\n')
        text = lines.pop()
        for (const line of lines) void handle(line).catch(() => socket.destroy())
      })
    }
    listen(socket)
    reply('220 Orbit Media (simulated)')
  }
  const server = secure?.implicit ? tls.createServer(secure, serve) : net.createServer(serve)
  server.on('tlsClientError', () => {})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    host: '127.0.0.1',
    port: server.address().port,
    username,
    password,
    tree,
    /** Names of what clients sent, with a star when it was encrypted. */
    commands,
    /** Hangs up on everyone, as a server does with quiet clients. */
    kick() {
      for (const socket of sockets) socket.destroy()
    },
    close() {
      for (const socket of sockets) socket.destroy()
      return new Promise((resolve) => server.close(resolve))
    }
  }
}
function demoTree() {
  const tree = new Map(
    ['/', '/campaigns', '/campaigns/winter', '/exports', '/public'].map((folder) => [folder, null])
  )
  tree.set('/README.txt', Buffer.from('Orbit media drop\nPut new pictures in /public.\n'))
  tree.set('/public/index.html', Buffer.from('<!doctype html>\n<title>Orbit</title>\n'))
  tree.set('/public/robots.txt', Buffer.from('User-agent: *\nAllow: /\n'))
  tree.set(
    '/exports/orders-2026-12.csv',
    Buffer.from(
      'order,total,status\n' +
        Array.from({ length: 400 }, (_, i) => `${1400 + i},${(i * 7.35 + 12).toFixed(2)},paid\n`).join(
          ''
        )
    )
  )
  tree.set('/campaigns/winter/copy.md', Buffer.from('# Winter\n\nFree delivery until January.\n'))
  return tree
}
module.exports = { startDemoFtp }
