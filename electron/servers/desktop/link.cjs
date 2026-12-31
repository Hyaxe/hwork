const crypto = require('node:crypto')
const net = require('node:net')
const tls = require('node:tls')
const { readRequest, answer } = require('./cleanpath.cjs')

const fingerprintOf = (raw) =>
  'SHA256:' + crypto.createHash('sha256').update(raw).digest('base64').replace(/=+$/, '')

/** The certificate a server presents, followed by those that signed it. */
function chain(socket) {
  const found = []
  for (
    let next = socket.getPeerCertificate(true);
    next?.raw && !found.some((raw) => raw.equals(next.raw));
    next = next.issuerCertificate
  )
    found.push(next.raw)
  return found
}

/**
 * Builds the WebSocket class IronRDP connects with. There is no proxy behind it: it opens the TCP connection,
 * turns on TLS and gives `verify` the certificate before the client sends a name or password.
 */
function createLink({ host, port, name, verify, fail, ready }) {
  return class Link extends EventTarget {
    binaryType = 'arraybuffer'
    readyState = 0
    #socket
    #waiting = Buffer.alloc(0)
    #started = false
    #sending = Promise.resolve()

    constructor() {
      super()
      queueMicrotask(() => {
        this.readyState = 1
        this.dispatchEvent(new Event('open'))
      })
    }
    #deliver(bytes) {
      if (this.readyState !== 1) return
      const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      this.dispatchEvent(new MessageEvent('message', { data }))
    }
    #stop(message) {
      if (message && this.readyState < 2) fail(message)
      this.close()
    }
    /** The client sends blobs, whose bytes take a moment to read. They leave in the order they came. */
    send(data) {
      this.#sending = this.#sending
        .then(async () =>
          this.#write(Buffer.from(data instanceof Blob ? await data.arrayBuffer() : data))
        )
        .catch(() => this.#stop('Remote Desktop connection lost.'))
    }
    #write(bytes) {
      if (this.readyState !== 1) return
      if (this.#started) return void this.#socket.write(bytes)
      this.#waiting = Buffer.concat([this.#waiting, bytes])
      const handshake = readRequest(this.#waiting)
      if (!handshake) return
      this.#started = true
      this.#open(handshake)
    }
    #open(handshake) {
      const plain = (this.#socket = net.connect({ host, port, noDelay: true }))
      let reply = Buffer.alloc(0)
      // A desktop where nothing happens is quiet too, so silence only counts until it opens.
      plain.setTimeout(20000, () => ready() || this.#stop('Remote Desktop unreachable.'))
      const lost = () => this.#stop('Remote Desktop unreachable.')
      plain.on('error', lost).on('close', lost)
      plain.once('connect', () => plain.write(handshake))
      const read = (chunk) => {
        reply = Buffer.concat([reply, chunk])
        if (reply.length < 4) return
        const size = reply.readUInt16BE(2)
        if (reply[0] !== 3 || size < 11) return this.#stop('Remote Desktop did not answer.')
        if (reply.length < size) return
        if (reply[5] !== 0xd0) return this.#stop('Remote Desktop did not answer.')
        // Without an answer to the offer, or with its first bit alone, the server has no TLS.
        if (reply[11] !== 2 || !reply.readUInt32LE(15))
          return this.#stop('Remote Desktop encryption unavailable.')
        plain.off('data', read).off('error', lost).off('close', lost)
        void this.#secure(plain, reply.subarray(0, size))
      }
      plain.on('data', read)
    }
    async #secure(plain, reply) {
      const socket = (this.#socket = tls.connect({
        socket: plain,
        // The certificate is checked by verify(), before anything private is sent.
        rejectUnauthorized: false,
        ...(net.isIP(name) ? { host: name } : { servername: name, host: name })
      }))
      socket.on('error', () => this.#stop('Remote Desktop connection lost.'))
      socket.on('close', () => this.#stop('Remote Desktop connection lost.'))
      try {
        await new Promise((resolve, reject) =>
          socket.once('secureConnect', resolve).once('close', reject)
        )
        plain.setTimeout(0)
        const certificates = chain(socket)
        if (!certificates.length) return this.#stop('Remote Desktop encryption unavailable.')
        await verify(fingerprintOf(certificates[0]), socket.authorized)
        if (this.readyState !== 1) return
        plain.setTimeout(20000)
        this.#deliver(answer(reply, certificates, host + ':' + port))
        socket.on('data', (chunk) => this.#deliver(chunk))
      } catch (error) {
        this.#stop(error?.message ?? 'Remote Desktop connection lost.')
      }
    }
    close() {
      if (this.readyState > 1) return
      this.readyState = 3
      this.#socket?.destroy()
      queueMicrotask(() =>
        this.dispatchEvent(
          Object.assign(new Event('close'), { code: 1000, reason: '', wasClean: true })
        )
      )
    }
  }
}
module.exports = { createLink }
