const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { createHash } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { nonce, proof, launch, acquire, attach } = require('./profile.cjs')
const { transport } = require('./socket.cjs')
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp'
}
function staticUI(root = path.resolve(__dirname, '../build')) {
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
  const hashes = Array.from(
    index.matchAll(/<script>([\s\S]*?)<\/script>/g),
    ([, code]) =>
      "'sha256-" + createHash('sha256').update(code.replace(/\r\n/g, '\n')).digest('base64') + "'"
  ).join(' ')
  return (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    const type = types[path.extname(file)]
    if (!file.startsWith(root + path.sep) || !type || /[\\:\x00]/.test(pathname))
      return res.writeHead(404).end()
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' " +
        hashes +
        "; connect-src 'self' ws://" +
        req.headers.host +
        "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; media-src 'self' blob: http: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'"
    )
    res.setHeader('Content-Type', type)
    fs.createReadStream(file)
      .on('error', () => res.writeHead(404).end())
      .pipe(res)
  }
}
async function startServer({ root, port = 0, dev = false, staticRoot, ...options }) {
  fs.mkdirSync(root, { recursive: true })
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Choose a valid port.')
  const release = await acquire(root)
  const file = path.join(root, 'runtime.json')
  try {
    const live = await attach(file)
    if (live) return live
    const token = nonce()
    const sockets = transport()
    const hmr = new EventEmitter()
    const server = http.createServer()
    let runtime,
      serve,
      vite,
      closed = false
    async function close() {
      if (closed) return
      closed = true
      const stopped = new Promise((resolve) => server.close(resolve))
      server.closeAllConnections()
      sockets.close()
      await runtime?.close()
      await vite?.close()
      await stopped
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(token)) fs.unlinkSync(file)
    }
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, '127.0.0.1', resolve)
      })
      port = server.address().port
      const host = '127.0.0.1:' + port,
        origin = 'http://' + host
      const cookie = 'hwork_' + port + '=' + proof(token, 'session')
      const valid = (req) =>
        req.headers.host === host &&
        req.headersDistinct.host?.length === 1 &&
        (req.headers.origin === undefined || req.headers.origin === origin)
      const signed = (req) => req.headers.cookie?.split(/;\s*/).includes(cookie)
      server.on('request', async (req, res) => {
        try {
          res.setHeader('Cache-Control', 'no-store')
          res.setHeader('Referrer-Policy', 'no-referrer')
          res.setHeader('X-Frame-Options', 'DENY')
          res.setHeader('X-Content-Type-Options', 'nosniff')
          if (!valid(req) || !/^\/(?![\/\\])/.test(req.url)) return res.writeHead(403).end()
          if (/^\/_alive\/[a-f0-9]{64}$/.test(req.url))
            return res.writeHead(204, { 'X-Hwork-Proof': proof(token, req.url.slice(8)) }).end()
          if (!serve) return res.writeHead(503).end()
          if (req.url.startsWith('/mcp/'))
            return runtime ? await runtime.mount(req, res) : res.writeHead(503).end()
          if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end()
          if (req.url === '/?token=' + token)
            return res
              .writeHead(303, {
                'Set-Cookie': cookie + '; HttpOnly; SameSite=Strict; Path=/',
                Location: '/'
              })
              .end()
          if (!signed(req)) return res.writeHead(403).end('Launch hwork to sign in.')
          if (req.url.startsWith('/media?'))
            return runtime ? await runtime.media(req, res) : res.writeHead(503).end()
          serve(req, res)
        } catch {
          if (!res.headersSent) res.writeHead(400)
          res.end()
        }
      })
      server.on('upgrade', (req, socket, head) => {
        socket.on('error', () => socket.destroy())
        if (!valid(req) || req.headers.origin !== origin || !signed(req))
          return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
        if (req.url === '/ws' && runtime) return sockets.upgrade(req, socket, head, runtime)
        const desktop = /^\/desktop\?server=([\w-]{1,80})$/.exec(req.url)
        if (desktop && runtime) return sockets.desktop(req, socket, head, runtime, desktop[1])
        if (dev && ['vite-hmr', 'vite-ping'].includes(req.headers['sec-websocket-protocol']))
          return hmr.emit('upgrade', req, socket, head)
        socket.destroy()
      })
      let started = false
      async function restart() {
        const old = runtime
        runtime = null
        sockets.reset()
        await old?.close()
        if (started)
          for (const key of Object.keys(require.cache))
            if (
              key.startsWith(path.resolve(__dirname, '../electron') + path.sep) ||
              key.startsWith(__dirname + path.sep)
            )
              delete require.cache[key]
        const profile = started && options.demo ? fs.mkdtempSync(path.join(root, 'restart-')) : root
        started = true
        const next = require('./runtime.cjs').createRuntime({ root: profile, origin, ...options })
        try {
          await next.ready
          runtime = next
        } catch (error) {
          await next.close()
          throw error
        }
      }
      await restart()
      if (dev) {
        vite = await require('vite').createServer({
          cacheDir: options.demo ? path.join(root, 'vite-cache') : undefined,
          logLevel: 'error',
          server: { middlewareMode: true, port, hmr: { server: hmr, clientPort: port } }
        })
        serve = vite.middlewares
      } else serve = staticUI(staticRoot)
      const info = { port, pid: process.pid, token }
      fs.writeFileSync(file, JSON.stringify(info), { mode: 0o600 })
      return {
        url: launch(info),
        origin,
        port,
        attached: false,
        close,
        restart,
        get clients() {
          return sockets.clients
        }
      }
    } catch (e) {
      await close()
      throw e
    }
  } finally {
    release()
  }
}
module.exports = { startServer }
