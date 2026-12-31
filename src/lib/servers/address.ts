import type { Auth, Draft, Protocol, Security } from './types'

export type Address = {
  username: string
  host: string
  port: number
  /** Only when the address names another protocol than SSH. */
  protocol?: Protocol
  security?: Security | null
}
const schemes: Record<string, { port: number; protocol?: Protocol; security?: Security }> = {
  ssh: { port: 22 },
  sftp: { port: 22, protocol: 'sftp' },
  ftp: { port: 21, protocol: 'ftp', security: 'explicit' },
  ftps: { port: 990, protocol: 'ftp', security: 'implicit' },
  rdp: { port: 3389, protocol: 'rdp' }
}
const hostPattern = /^[a-z0-9:][a-z0-9.:-]{0,252}$/i
const userPattern = /^[\w@.-]{1,128}$/

/** Reads user@host, user@host:port, user@[ipv6]:port and the same after ssh, sftp, ftp, ftps or rdp://. */
export function parseAddress(value: string): Address | null {
  const match =
    /^(?:(ssh|sftp|ftps?|rdp):\/\/)?([^\s@]+)@(\[[^\]\s]+\]|[^\s:/]+)(?::(\d{1,5}))?\/?$/i.exec(
      value.trim()
    )
  if (!match) return null
  const { port: usual, ...kind } = schemes[(match[1] ?? 'ssh').toLowerCase()]
  const host = match[3].replace(/^\[|\]$/g, '')
  const port = Number(match[4] ?? usual)
  if (!hostPattern.test(host) || !userPattern.test(match[2]) || port < 1 || port > 65535) return null
  return { username: match[2], host, port, ...kind }
}

export type Command = Partial<Address> & { auth?: Auth; keyPath?: string; jump?: string }
const withValue = 'BbcDEeFIiJLlmOoPpQRSWw'

function words(line: string) {
  return Array.from(line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g), (m) => m[1] ?? m[2] ?? m[3])
}
/** Reads the parts of an ssh command that a server profile can hold. */
export function parseCommand(line: string): Command | null {
  const [program, ...rest] = words(line.trim())
  if (!program) return null
  if (!/^(.*[\\/])?ssh(\.exe)?$/i.test(program)) return rest.length ? null : parseAddress(program)
  const result: Command = {}
  let target = ''
  while (rest.length) {
    const word = rest.shift()!
    if (!word.startsWith('-')) {
      // A second plain word starts the remote command.
      if (target) break
      target = word
      continue
    }
    const flag = word[1]
    if (!flag || !withValue.includes(flag)) continue
    const value = word.length > 2 ? word.slice(2) : (rest.shift() ?? '')
    if (flag === 'p') result.port = Number(value)
    else if (flag === 'l') result.username = value
    else if (flag === 'i') {
      result.auth = 'key'
      result.keyPath = value
    } else if (flag === 'J') result.jump = value
    else if (flag === 'o') {
      const [, name = '', setting = ''] = /^(\w+)\s*[= ]\s*(.+)$/.exec(value) ?? []
      if (/^port$/i.test(name)) result.port = Number(setting)
      else if (/^user$/i.test(name)) result.username = setting
      else if (/^identityfile$/i.test(name)) {
        result.auth = 'key'
        result.keyPath = setting
      } else if (/^proxyjump$/i.test(name)) result.jump = setting
    }
  }
  if (!target) return null
  const address = parseAddress(target)
  if (address) {
    result.username = address.username
    result.host = address.host
    if (address.protocol) Object.assign(result, address)
    if (/:\d+\/?$/.test(target)) result.port ??= address.port
  } else if (hostPattern.test(target)) result.host = target
  else return null
  if (
    result.port !== undefined &&
    !(Number.isInteger(result.port) && result.port > 0 && result.port < 65536)
  )
    delete result.port
  return result
}

export function formatAddress(row: Address) {
  const usual = { ssh: 22, sftp: 22, ftp: row.security === 'implicit' ? 990 : 21, rdp: 3389 }
  const hidden = row.port === usual[row.protocol ?? 'ssh']
  return row.username + '@' + row.host + (hidden ? '' : ':' + row.port)
}
export function blank(): Draft {
  return {
    name: '',
    protocol: 'ssh',
    security: null,
    host: '',
    port: 22,
    username: '',
    auth: 'agent',
    jumpId: null,
    folder: '',
    tags: [],
    environment: 'none'
  }
}

export const join = (folder: string, name: string) =>
  (folder === '/' ? '' : folder.replace(/\/+$/, '')) + '/' + name
export const parent = (path: string) =>
  path.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/'
export const basename = (path: string) => path.split('/').at(-1) || '/'
export const quote = (path: string) =>
  /^[\w@%+=:,./-]+$/.test(path) ? path : "'" + path.replace(/'/g, "'\\''") + "'"
export function bytes(size: number) {
  if (size < 1000) return size + ' B'
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = size
  let unit = -1
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return (value < 10 ? value.toFixed(1) : Math.round(value)) + ' ' + units[unit]
}
