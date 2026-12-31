import { call } from '$lib/api'

/** The page side of electron/databases/values.cjs. Bytes are Uint8Array here. */
const tags = new Set(['$date', '$bytes', '$bigint', '$number', '$set', '$plain'])
type Tagged = Record<string, any>

export function encode(value: any): any {
  if (typeof value === 'bigint') return { $bigint: String(value) }
  if (typeof value === 'number') return Number.isFinite(value) ? value : { $number: String(value) }
  if (!value || typeof value !== 'object') return value
  if (value instanceof Date)
    return { $date: Number.isNaN(value.getTime()) ? null : value.toISOString() }
  if (value instanceof Uint8Array) {
    let text = ''
    for (let i = 0; i < value.length; i += 8192)
      text += String.fromCharCode(...value.subarray(i, i + 8192))
    return { $bytes: btoa(text) }
  }
  if (value instanceof Set) return { $set: [...value].map(encode) }
  if (Array.isArray(value)) return value.map(encode)
  const keys = Object.keys(value)
  const result: Tagged = Object.fromEntries(keys.map((key) => [key, encode(value[key])]))
  return keys.length === 1 && tags.has(keys[0]) ? { $plain: result } : result
}

export function decode(value: any): any {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = decode(value[i])
    return value
  }
  const keys = Object.keys(value)
  if (keys.length === 1 && tags.has(keys[0])) {
    const inner = value[keys[0]]
    if (keys[0] === '$date') return new Date(inner ?? NaN)
    if (keys[0] === '$bytes') return Uint8Array.from(atob(inner), (c) => c.charCodeAt(0))
    if (keys[0] === '$bigint') return BigInt(inner)
    if (keys[0] === '$number') return Number(inner)
    if (keys[0] === '$set') return new Set(inner.map(decode))
    for (const key of Object.keys(inner)) inner[key] = decode(inner[key])
    return inner
  }
  for (const key of keys) value[key] = decode(value[key])
  return value
}

/**
 * Asks the database engine for one of the actions listed in electron/databases/channels.cjs.
 * The runtime adds the connection, opens it when needed and asks the user before what must be confirmed.
 * A rejection with "Cancelled." means the user said no: see `dismissed`.
 */
export async function engine<T = any>(
  connection: string,
  channel: string,
  args: unknown = {}
): Promise<T> {
  return decode(await call('databases', 'engine', { id: connection, channel, args: encode(args) }))
}

/** A file dialog. The engine refuses any path that did not come from here. */
export const chooseFile = (options: {
  title: string
  extensions?: string[]
  save?: boolean
  name?: string
}) => call<string | null>('databases', 'browse', options)
