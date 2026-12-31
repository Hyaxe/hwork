/** Database values that JSON cannot hold travel as an object with one of these keys. */
const tags = new Set(['$date', '$bytes', '$bigint', '$number', '$set', '$plain'])
function encode(value) {
  if (typeof value === 'bigint') return { $bigint: String(value) }
  if (typeof value === 'number') return Number.isFinite(value) ? value : { $number: String(value) }
  if (!value || typeof value !== 'object') return value
  if (value instanceof Date)
    return { $date: Number.isNaN(value.getTime()) ? null : value.toISOString() }
  if (ArrayBuffer.isView(value))
    return {
      $bytes: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('base64')
    }
  if (value instanceof ArrayBuffer) return { $bytes: Buffer.from(value).toString('base64') }
  if (value instanceof Map) return encode(Object.fromEntries(value))
  if (value instanceof Set) return { $set: [...value].map(encode) }
  if (Array.isArray(value)) return value.map(encode)
  const keys = Object.keys(value),
    result = {}
  for (const key of keys)
    Object.defineProperty(result, key, {
      value: encode(value[key]),
      enumerable: true,
      configurable: true,
      writable: true
    })
  return keys.length === 1 && tags.has(keys[0]) ? { $plain: result } : result
}
function decode(value) {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(decode)
  const keys = Object.keys(value)
  if (keys.length === 1 && tags.has(keys[0])) {
    const inner = value[keys[0]]
    if (keys[0] === '$date') return new Date(inner ?? NaN)
    if (keys[0] === '$bytes') return Buffer.from(inner, 'base64')
    if (keys[0] === '$bigint') return BigInt(inner)
    if (keys[0] === '$number') return Number(inner)
    if (keys[0] === '$set') return new Set(inner.map(decode))
    return Object.fromEntries(Object.entries(inner).map(([key, item]) => [key, decode(item)]))
  }
  return Object.fromEntries(keys.map((key) => [key, decode(value[key])]))
}
module.exports = { encode, decode }
