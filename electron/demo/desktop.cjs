const net = require('node:net')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')

/** Accepts the first step of the Remote Desktop handshake and nothing else. */
async function startDemoDesktop() {
  const sockets = new Set()
  const server = net.createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {}).on('close', () => sockets.delete(socket))
    socket.once('data', () =>
      socket.write(Buffer.from('030000130ed000001234000200080002000000', 'hex'))
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    host: '127.0.0.1',
    port: server.address().port,
    username: 'ORBIT\\operator',
    password: randomUUID(),
    close() {
      for (const socket of sockets) socket.destroy()
      return new Promise((resolve) => server.close(resolve))
    }
  }
}
module.exports = { startDemoDesktop }
