const crypto = require('node:crypto')
const net = require('node:net')
function validText(value, pattern, label) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!pattern.test(text)) throw new Error('Invalid ' + label + '.')
  return text
}
function port(value, zero = false) {
  if (!Number.isInteger(value) || value < (zero ? 0 : 1) || value > 65535)
    throw new Error('Invalid port.')
  return value
}
function host(value) {
  return validText(value, /^[a-zA-Z0-9:][a-zA-Z0-9.:-]{0,252}$/, 'host')
}
function request(open) {
  return new Promise((resolve, reject) =>
    open((error, value) => (error ? reject(error) : resolve(value)))
  )
}

function closeTunnel(tunnel) {
  tunnel.closed = true
  tunnel.listener.close()
  for (const socket of tunnel.clients) socket.destroy()
}

async function openTunnel(session, data) {
  const target = host(data.target)
  const remotePort = port(data.remotePort)
  const localPort = port(data.localPort, true)
  const clients = new Set()
  const listener = net.createServer((socket) => {
    if (clients.size >= 32) return socket.destroy()
    clients.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => clients.delete(socket))
    session.client.forwardOut('127.0.0.1', socket.remotePort, target, remotePort, (error, channel) => {
      if (error) return socket.destroy()
      if (socket.destroyed) return channel.destroy()
      channel.on('error', () => socket.destroy())
      socket.once('close', () => channel.destroy())
      channel.once('close', () => socket.destroy())
      socket.pipe(channel).pipe(socket)
    })
  })
  const id = crypto.randomUUID()
  const tunnel = { id, clients, listener, closed: false, target, remotePort, localPort }
  await new Promise((resolve, reject) => {
    listener.on('error', (error) => {
      session.tunnels.delete(id)
      closeTunnel(tunnel)
      reject(error)
    })
    listener.listen({ host: '127.0.0.1', port: localPort, exclusive: true }, resolve)
  })
  if (session.closed) {
    closeTunnel(tunnel)
    throw new Error('Disconnected.')
  }
  tunnel.localPort = listener.address().port
  session.tunnels.set(id, tunnel)
  return { id, localPort: tunnel.localPort, target, remotePort }
}

module.exports = { validText, port, host, request, closeTunnel, openTunnel }
