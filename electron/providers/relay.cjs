const { createServer } = require('node:http')
const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const { planTools } = require('../agent/orchestration.cjs')
const readTools = [
  'list_resources',
  'ssh_read_file',
  'ssh_list_files',
  'terminal_read',
  'desktop_screenshot',
  'db_query',
  'db_schema',
  ...planTools
]

// A CLI reads its MCP config once. Only the current turn has a live upstream route.
function relay(agent, access) {
  let target,
    closed = false
  const authorization = 'Bearer ' + randomBytes(32).toString('base64url')
  const server = createServer(async (req, res) => {
    if (
      !target ||
      req.headers.origin ||
      req.headers.host !== '127.0.0.1:' + server.address()?.port ||
      req.method !== 'POST' ||
      req.url !== '/mcp' ||
      req.headers.authorization !== authorization
    )
      return res.writeHead(403).end()
    const endpoint = target
    if (access === 'plan') {
      try {
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 128000) return res.writeHead(413).end()
          chunks.push(chunk)
        }
        const rpc = JSON.parse(Buffer.concat(chunks))
        if (
          endpoint !== target ||
          (rpc.method === 'tools/call' && !readTools.includes(rpc.params?.name))
        )
          return res.writeHead(403).end()
        req = Object.assign(require('node:stream').Readable.from(chunks), {
          method: req.method,
          headers: req.headers
        })
      } catch {
        return res.writeHead(400).end()
      }
    }
    req.url = target.path
    req.headers.authorization = target.headers.Authorization
    Promise.resolve(agent.handle(req, res)).catch(() => res.destroy())
  })
  const ready = once(server, 'listening').then(() => {
    if (closed) {
      server.close()
      return
    }
    return {
      url: 'http://127.0.0.1:' + server.address().port + '/mcp',
      headers: { Authorization: authorization }
    }
  })
  server.listen(0, '127.0.0.1')
  return {
    ready,
    set(value) {
      target = value
    },
    close() {
      target = null
      closed = true
      if (server.listening) {
        server.close()
        server.closeAllConnections()
      }
    }
  }
}
module.exports = { relay }
