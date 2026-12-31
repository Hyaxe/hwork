/**
 * RDCleanPath, the few DER messages IronRDP exchanges with whoever opens its connection. The client hands over
 * the first packet of the handshake and gets back the server's answer with its certificates.
 */
function pack(tag, ...parts) {
  const body = Buffer.concat(parts)
  if (body.length < 128) return Buffer.concat([Buffer.from([tag, body.length]), body])
  const size = Buffer.from(body.length.toString(16).padStart(body.length > 0xffff ? 6 : 4, '0'), 'hex')
  return Buffer.concat([Buffer.from([tag, 0x80 | size.length]), size, body])
}
/** One element at an offset, or null while bytes are missing. */
function unpack(bytes, at = 0) {
  if (bytes.length < at + 2) return null
  let size = bytes[at + 1],
    start = at + 2
  if (size & 0x80) {
    const count = size & 0x7f
    if (!count || count > 3) throw Error('Invalid message.')
    if (bytes.length < start + count) return null
    size = bytes.readUIntBE(start, count)
    start += count
  }
  const end = start + size
  return bytes.length < end ? null : { tag: bytes[at], body: bytes.subarray(start, end), end }
}
const field = (number, value) => pack(0xa0 + number, value)
const version = field(0, pack(2, Buffer.from([0x0d, 0x3e])))

/** The handshake packet of a request, or null while it is incomplete. */
function readRequest(bytes) {
  if (bytes.length && bytes[0] !== 0x30) throw Error('Invalid message.')
  const message = unpack(bytes)
  if (!message) return null
  for (let at = 0, item; (item = unpack(message.body, at)); at = item.end)
    if (item.tag === 0xa6) return unpack(item.body).body
  throw Error('Invalid message.')
}
const answer = (handshake, certificates, address) =>
  pack(
    0x30,
    version,
    field(6, pack(4, handshake)),
    field(7, pack(0x30, ...certificates.map((raw) => pack(4, raw)))),
    field(9, pack(0x0c, Buffer.from(address)))
  )

module.exports = { pack, unpack, readRequest, answer }
