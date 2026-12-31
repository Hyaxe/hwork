const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')

function local(value) {
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    !path.isAbsolute(value) ||
    /^[/\\]{2}|[\x00-\x1f]/.test(value) ||
    value.slice(path.parse(value).root.length).includes(':') ||
    (process.platform === 'win32' && !/^[a-z]:[/\\]/i.test(value))
  )
    throw Error('Choose an absolute local path.')
  return path.normalize(value)
}
/** Checks a password typed in the interface. Errors never repeat the value. */
function credential(value) {
  if (
    !value ||
    typeof value.secret !== 'string' ||
    value.secret.length > 16384 ||
    value.secret.includes('\0') ||
    typeof value.remember !== 'boolean'
  )
    throw Error('Invalid password.')
  return { secret: value.secret, remember: value.remember }
}
async function browse(value) {
  const folder = local(value || os.homedir())
  const home = os.homedir()
  const drives =
    process.platform === 'win32'
      ? Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => letter + ':\\')
      : ['/']
  const roots = [
    home,
    ...(
      await Promise.all(
        drives.map(async (d) => {
          try {
            await fs.access(d)
            return d
          } catch {
            return null
          }
        })
      )
    ).filter(Boolean)
  ]
  const entries = (
    await Promise.all(
      (await fs.readdir(folder, { withFileTypes: true })).map(async (d) => {
        const file = path.join(folder, d.name)
        const kind = d.isSymbolicLink() ? await fs.stat(file).catch(() => null) : d
        if (!kind?.isFile() && !kind?.isDirectory()) return null
        return { name: d.name, path: file, directory: kind.isDirectory() }
      })
    )
  ).filter(Boolean)
  entries.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name))
  return {
    path: folder,
    parent: path.dirname(folder) === folder ? null : path.dirname(folder),
    roots,
    entries
  }
}
function createUI(push, connected, home = os.homedir()) {
  const pending = new Map()
  function finish(id, value) {
    const entry = pending.get(id)
    if (!entry) return false
    pending.delete(id)
    entry.resolve(value)
    push({ event: 'interaction-closed', id })
    return true
  }
  function ask(type, { signal, ...options }) {
    if (!connected() || signal?.aborted) return Promise.resolve(type === 'confirm' ? false : null)
    const id = randomUUID()
    const request = { ...options, type, id }
    return new Promise((resolve) => {
      pending.set(id, { request, resolve })
      signal?.addEventListener('abort', () => finish(id, type === 'confirm' ? false : null), {
        once: true
      })
      push({ event: 'interaction', request })
    })
  }
  return {
    confirm: (opts) => ask('confirm', opts),
    pick: (opts) => ask('pick', opts),
    /** Resolves to `{ secret, remember }` or null. The answer goes to the caller only. */
    password: (opts) => ask('password', opts),
    async invoke(action, p) {
      if (action === 'pending') return Array.from(pending.values(), (x) => x.request)
      if (action === 'browse') return browse(p.path ?? home)
      if (action !== 'resolve') throw Error('Unknown interaction action.')
      const { id, value } = p
      const request = pending.get(id)?.request
      if (!request) return false
      if (request.type === 'confirm') {
        if (typeof value !== 'boolean') throw Error('Answer yes or no.')
      } else if (request.type === 'password')
        return finish(id, value === null ? null : credential(value))
      else if (value !== null) {
        const file = local(value)
        if (request.kind === 'folder') {
          if (!(await fs.stat(file)).isDirectory()) throw Error('Select a folder.')
        } else {
          if (
            request.extensions?.length &&
            !request.extensions.some((ext) => file.toLowerCase().endsWith('.' + ext.toLowerCase()))
          )
            throw Error('Unsupported file extension.')
          if (request.kind === 'save') {
            if (!(await fs.stat(path.dirname(file))).isDirectory()) throw Error('Choose a folder.')
          } else if (!(await fs.stat(file)).isFile()) throw Error('Select a file.')
        }
        return finish(id, file)
      }
      return finish(id, value)
    },
    close() {
      for (const [id, { request }] of pending) finish(id, request.type === 'confirm' ? false : null)
    }
  }
}
module.exports = { createUI, credential, local }
