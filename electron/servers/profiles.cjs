const { randomUUID } = require('node:crypto')
const { validText, host, port } = require('./network.cjs')
const os = require('node:os')
const path = require('node:path')

function localKey(value) {
  if (!value) return null
  const file = validText(value, /^[^\p{Cc}\p{Cf}]{1,2048}$/u, 'key path')
  const absolute = /^~[\\/]/.test(file) ? path.join(os.homedir(), file.slice(2)) : file
  if (
    !path.isAbsolute(absolute) ||
    (process.platform === 'win32' && !/^[A-Za-z]:[\\/][^:]*$/.test(absolute))
  )
    throw Error('Choose an absolute local key path.')
  return path.normalize(absolute)
}
/** FTP and Remote Desktop accounts can be an email address or DOMAIN\user. */
const anyUser = /^[^\p{Cc}\p{Cf}"]{1,128}$/u
function profile(data) {
  const protocol = validText(data.protocol || 'ssh', /^(ssh|sftp|ftp|rdp)$/, 'protocol')
  const ssh = protocol === 'ssh' || protocol === 'sftp'
  const auth = ssh
    ? validText(data.auth, /^(agent|key|password)$/, 'authentication method')
    : 'password'
  return {
    id: randomUUID(),
    name: validText(data.name, /^[^\p{Cc}\p{Cf}]{1,80}$/u, 'name'),
    protocol,
    security:
      protocol === 'ftp'
        ? validText(data.security || 'explicit', /^(explicit|implicit|none)$/, 'encryption')
        : null,
    host: host(data.host),
    port: port(data.port),
    username: validText(data.username, ssh ? /^[a-zA-Z0-9_@.-]{1,128}$/ : anyUser, 'username'),
    auth,
    keyPath: auth === 'key' ? localKey(data.keyPath) : null,
    environment: validText(
      data.environment || 'none',
      /^(production|staging|dev|none)$/,
      'environment'
    ),
    folder: String(data.folder || '').slice(0, 100),
    tags: Array.isArray(data.tags) ? data.tags.slice(0, 30).map((t) => String(t).slice(0, 80)) : [],
    // The data connections of FTP cannot follow it through a jump host.
    jumpId:
      data.jumpId && protocol !== 'ftp' ? validText(data.jumpId, /^[a-f0-9-]{36}$/, 'jump host') : null,
    fingerprint: null,
    forwards: []
  }
}
function parseConfig(source, user) {
  const rows = []
  let blocks = []
  for (const line of source.split(/\r?\n/)) {
    const [key, ...values] = line
      .replace(/#.*/, '')
      .trim()
      .replace(/^(\w+)\s*=\s*/, '$1 ')
      .split(/\s+/)
    if (!key) continue
    const value = values.join(' ').replace(/^"(.*)"$/, '$1')
    switch (key.toLowerCase()) {
      case 'host':
        blocks = values
          .filter((n) => !/[!*?]/.test(n))
          .map((name) => ({ name, host: name, port: 22, username: user, auth: 'agent' }))
        rows.push(...blocks)
        break
      case 'match':
        blocks = []
        break
      case 'hostname':
        for (const row of blocks) row.host = value
        break
      case 'user':
        for (const row of blocks) row.username = value
        break
      case 'port':
        for (const row of blocks) row.port = Number(value)
        break
      case 'identityfile':
        for (const row of blocks) {
          if (row.keyPath || value === 'none') continue
          row.auth = 'key'
          try {
            row.keyPath = localKey(value)
          } catch {
            row.keyPath = null
          }
        }
        break
    }
  }
  return rows.filter((row) => {
    try {
      profile(row)
      return true
    } catch {
      return false
    }
  })
}
module.exports = { localKey, profile, parseConfig }
