const { WebSocketServer } = require('ws')
function connect(ws, runtime) {
  const active = new Set()
  ws.alive = true
  ws.on('pong', () => (ws.alive = true))
  ws.on('error', () => {
    if (ws.readyState === 1) ws.terminate()
  })
  function send(frame) {
    if (ws.readyState !== 1) return
    const body = JSON.stringify(frame)
    const size = Buffer.byteLength(body)
    if (size > 32 * 1024 * 1024 && !frame.event)
      return send({
        id: frame.id,
        ok: false,
        error: 'Response exceeds 32 MiB. Request a smaller result.'
      })
    if (ws.bufferedAmount + size > 32 * 1024 * 1024) return ws.terminate()
    ws.send(body)
  }
  ws.once('close', runtime.subscribe(send))
  ws.on('message', async (bytes, binary) => {
    let id
    try {
      if (binary) throw Error()
      const frame = JSON.parse(bytes.toString())
      if (
        !frame ||
        typeof frame !== 'object' ||
        typeof frame.module !== 'string' ||
        typeof frame.action !== 'string' ||
        Object.keys(frame).some((key) => !['id', 'module', 'action', 'payload'].includes(key)) ||
        !(
          (Number.isSafeInteger(frame.id) && frame.id >= 0) ||
          (typeof frame.id === 'string' && /^[\w-]{1,80}$/.test(frame.id))
        ) ||
        !frame.payload ||
        Array.isArray(frame.payload) ||
        typeof frame.payload !== 'object' ||
        active.has(frame.id) ||
        active.size >= 64
      )
        throw Error()
      id = frame.id
      active.add(id)
      const value = await runtime.call(frame.module, frame.action, frame.payload)
      send({ id, ok: true, value: value ?? null })
    } catch (error) {
      if (id === undefined) return ws.close(1008, 'Invalid request')
      const message = String(error.message || 'Action failed').slice(0, 1000)
      const detail = error.detail ? { message } : undefined
      if (detail)
        for (const key of ['position', 'line', 'change'])
          if (Number.isSafeInteger(error.detail[key]) && error.detail[key] > 0)
            detail[key] = error.detail[key]
      send({ id, ok: false, error: message, detail })
    } finally {
      active.delete(id)
    }
  })
}
function transport() {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 6 * 1024 * 1024,
    perMessageDeflate: false
  })
  const timer = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate()
      else {
        ws.alive = false
        ws.ping()
      }
    }
  }, 25000)
  function reset() {
    for (const ws of sockets.clients) ws.terminate()
  }
  return {
    reset,
    get clients() {
      return sockets.clients.size
    },
    upgrade(req, socket, head, runtime) {
      sockets.handleUpgrade(req, socket, head, (ws) => connect(ws, runtime))
    },
    close() {
      clearInterval(timer)
      reset()
      sockets.close()
    }
  }
}
module.exports = { transport }
