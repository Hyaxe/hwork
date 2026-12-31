const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')

const { visible, recycle, watchers } = require('./platform.cjs')
const maxBytes = 2 * 1024 * 1024
const maxMatches = 200
const generated = new Set([
  'node_modules',
  '.venv',
  'venv',
  'bin',
  'obj',
  'coverage',
  'dist',
  'build',
  'target',
  '.svelte-kit',
  '.next',
  '__pycache__',
  '.cache',
  'artifacts'
])
const sensitiveName =
  /^(?:\.git(?:config|modules|credentials|-credentials)?|\.hg|\.svn|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.config|\.hwork|\.h3|\.npmrc|\.yarnrc(?:\.yml)?|\.netrc|_netrc|\.pypirc|\.env(?:[.-].*)?|id_(?:rsa|ecdsa|ed25519|dsa)(?:\..*)?|.*(?:secret|credential|password|passwd|auth-token|access-token).*|\.vault|\.npm|\.bash_history|\.zsh_history|keychain|oauth\.json|\.htpasswd|\.pem|\.pgpass|\.git-credentials|\.envrc|\.codex|\.claude|\.local)$/i
const unsafe =
  /[\x00-\x1f<>:"\\|?*\x7f\u202a-\u202e\u2066-\u2069]|[. ]$|^\.{1,2}$|^(?:nul|prn|con|aux|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)|~[0-9](?:\.|$)/i
const secret =
  /-----BEGIN [^-\n]*PRIVATE KEY-----|(?:^|[\s"'])(?:sk-[a-zA-Z0-9_-]{20,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-[\w-]{10,})|(?:authorization\s*:\s*(?:basic|bearer)\s+\S+)|(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^/\s:@]+:[^/\s@]+@|(?:password|passwd|access[_-]?token|api[_-]?key|private[_-]?key|client[_-]?secret|secret[_-]?key|token|secret)["']?\s*[:=]\s*["']?[^\s"'\x60,;{}]{3,}/im
const denied = 'Choose a regular local project file without links or protected names.'
const changed = 'File changed on disk. Copy your edits before reloading.'

function check(value, message = denied) {
  if (!value) throw new Error(message)
}
function allowed(part) {
  return !!part && part.length <= 255 && !/^\.git$/i.test(part) && !unsafe.test(part)
}
function validate(text) {
  check(
    typeof text === 'string' && Buffer.byteLength(text) <= maxBytes,
    'File exceeds the 2 MiB limit.'
  )
  check(!text.includes('\0') && Buffer.from(text).toString() === text, 'Open a UTF-8 text file.')
}
async function verify(folder, relative, directory = false) {
  check(typeof folder === 'string' && path.isAbsolute(folder) && !/^[/\\]{2}/.test(folder))
  check(typeof relative === 'string' && relative.length < 4096)
  const parts = directory && relative === '' ? [] : relative.split('/')
  check(parts.every(allowed))
  const root = path.resolve(folder)
  const start = path.parse(root).root
  check(root !== start && !root.split(path.sep).some((part) => /^\.git$/i.test(part)))
  let absolute = start
  const segments = [...root.slice(start.length).split(path.sep).filter(Boolean), ...parts]
  let st
  for (let i = 0; i < segments.length; i++) {
    absolute = path.join(absolute, segments[i])
    st = await fs.lstat(absolute, { bigint: true })
    check(!st.isSymbolicLink())
    if (directory || i < segments.length - 1) check(st.isDirectory())
    else check(st.isFile() && st.nlink === 1n)
  }
  check(path.relative(root, absolute).split(path.sep).join('/') === relative)
  check(path.relative(absolute, await fs.realpath(absolute)) === '')
  return { absolute, st }
}
function same(a, b) {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.mtimeNs === b.mtimeNs &&
    a.size === b.size &&
    a.ctimeNs === b.ctimeNs &&
    b.nlink === 1n
  )
}
async function read(handle, expected) {
  const st = await handle.stat({ bigint: true })
  check(same(expected, st) && st.isFile(), changed)
  check(st.size <= BigInt(maxBytes), 'File exceeds the 2 MiB limit.')
  const bytes = Buffer.alloc(Number(st.size))
  let offset = 0
  while (offset < bytes.length) {
    const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
    check(bytesRead, changed)
    offset += bytesRead
  }
  check(same(st, await handle.stat({ bigint: true })), changed)
  const bom = bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191]))
  let raw
  try {
    raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('Open a UTF-8 text file.')
  }
  validate(raw)
  const endings = new Set()
  for (const match of raw.matchAll(/\r\n?|\n/g)) {
    endings.add(match[0])
    if (endings.size > 1) break
  }
  const eol =
    endings.size > 1 ? 'Mixed' : endings.has('\r\n') ? 'CRLF' : endings.has('\r') ? 'CR' : 'LF'
  const version = createHash('sha256')
    .update([st.dev, st.ino, st.mtimeNs, st.ctimeNs].join(':'))
    .update(bytes)
    .digest('hex')
  return { bytes, doc: { version, bom, eol, text: raw.replace(/\r\n?/g, '\n') } }
}
async function write(handle, bytes) {
  let offset = 0
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset, offset)
    check(bytesWritten, 'Write failed.')
    offset += bytesWritten
  }
  await handle.truncate(bytes.length)
  await handle.sync()
}
async function documentAction(action, p) {
  const { absolute, st } = await verify(p.folder, p.path)
  const flags =
    (action === 'save' ? constants.O_RDWR : constants.O_RDONLY) |
    (constants.O_NOFOLLOW || 0) |
    (constants.O_NONBLOCK || 0)
  const handle = await fs.open(absolute, flags)
  try {
    const { bytes, doc } = await read(handle, st)
    const sensitive = (text) =>
      p.path
        .split('/')
        .some((part) => sensitiveName.test(part) || /\.(key|pem|pfx|p12)$/i.test(part)) ||
      secret.test(text)
    if (action === 'open') return { ...doc, sensitive: sensitive(doc.text) }
    check(doc.version === p.version, changed)
    if (action === 'selection') {
      const { start, end } = p
      check(
        Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 0 &&
          start < end &&
          end <= doc.text.length &&
          end - start <= 32000,
        'Select up to 32,000 characters.'
      )
      const text = doc.text.slice(start, end)
      validate(text)
      const line = (n) => doc.text.slice(0, n).split('\n').length
      return p.path + ' · L' + line(start) + '–' + line(end - 1) + '\n' + text
    }
    validate(p.text)

    const eol = { Mixed: '\n', LF: '\n', CRLF: '\r\n', CR: '\r' }[doc.eol]
    const output = Buffer.from((doc.bom ? '\ufeff' : '') + p.text.replace(/\r\n?|\n/g, eol))
    check(output.length <= maxBytes, 'File exceeds the 2 MiB limit.')
    const before = await verify(p.folder, p.path)
    check(same(st, before.st) && same(st, await handle.stat({ bigint: true })), changed)
    try {
      await write(handle, output)
    } catch {
      try {
        await write(handle, bytes)
      } catch {
        throw new Error('Write and recovery failed. Keep your draft and check the file immediately.')
      }
      throw new Error('Write failed. The original content was restored.')
    }
    const after = await verify(p.folder, p.path)
    const saved = await read(handle, after.st)
    check(saved.bytes.equals(output), changed)
    return { ...saved.doc, sensitive: sensitive(saved.doc.text) }
  } finally {
    await handle.close()
  }
}

async function entries(folder, relative, limit) {
  const { absolute } = await verify(folder, relative, true)
  const items = []
  const directory = await fs.opendir(absolute)
  let count = 0
  for await (const entry of directory) {
    if (++count > limit) return { items, partial: true, count: limit }
    if (!allowed(entry.name) || entry.isSymbolicLink() || !(entry.isDirectory() || entry.isFile()))
      continue
    const key = relative ? relative + '/' + entry.name : entry.name
    items.push({ path: key, name: entry.name, directory: entry.isDirectory() })
  }
  return { items, partial: false, count }
}

async function buildIndex(folder) {
  const pending = ['']
  const files = []
  let budget = 50000,
    characters = 4000000,
    partial = false
  for (let i = 0; i < pending.length && budget > 0; i++) {
    let result
    try {
      result = await entries(folder, pending[i], Math.min(8000, budget))
    } catch (error) {
      if (!i) throw error
      partial = true
      continue
    }
    budget -= result.count
    partial ||= result.partial
    for (const item of result.items) {
      characters -= item.path.length
      if (characters < 0) return { files: await visible(folder, files), partial: true }
      if (item.directory) {
        if (generated.has(item.name.toLowerCase())) continue
        if (pending.length < 3000) pending.push(item.path)
        else partial = true
      } else files.push(item)
    }
  }
  return { files: await visible(folder, files), partial: partial || budget === 0 }
}
function score(item, term) {
  const name = item.name.toLowerCase()
  if (name === term) return 1000
  if (name.startsWith(term)) return 900
  if (name.includes(term)) return 800
  const key = item.path.toLowerCase()
  if (key.includes(term)) return 700
  let n = 0
  for (let i = 0; i < key.length; i++) {
    if (key[i] === term[n] && ++n === term.length) return 500 - Math.min(i, 499)
  }
  return 0
}
function search(index, query) {
  const terms = query.toLowerCase().trim().split(/\s+/)
  check(terms.length <= 12, 'Use up to 12 search terms.')
  const best = []
  let hits = 0
  for (const item of index.files) {
    let rank = 0
    for (const term of terms) {
      const points = score(item, term)
      if (!points) {
        rank = 0
        break
      }
      rank += points
    }
    if (!rank) continue
    hits++
    let lo = 0,
      hi = best.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1,
        candidate = best[mid]
      if (
        rank > candidate.rank ||
        (rank === candidate.rank && item.path.length < candidate.item.path.length)
      )
        hi = mid
      else lo = mid + 1
    }
    if (lo >= maxMatches) continue
    best.splice(lo, 0, { rank, item })
    if (best.length > maxMatches) best.pop()
  }
  return { items: best.map((match) => match.item), partial: index.partial || hits > maxMatches }
}

async function destination(folder, key) {
  const target = await source(folder, key)
  const exists = await fs.lstat(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  check(!exists, 'A project item with that name already exists.')
  return target
}

/** A rename replaces an existing file, and a hard link never does. */
async function move(from, to) {
  try {
    await fs.link(from, to)
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('A project item with that name already exists.')
    // Some drives have no hard links.
    return fs.rename(from, to)
  }
  try {
    await fs.unlink(from)
  } catch (error) {
    await fs.unlink(to)
    throw error
  }
}

async function mutate(action, p) {
  if (action === 'create') {
    const target = await destination(p.folder, p.path)
    if (p.directory) await fs.mkdir(target)
    else {
      const body = p.text ?? ''
      validate(body)
      await fs.writeFile(target, body, { flag: 'wx' })
    }
  } else {
    check(p.path)
    const directory = (await fs.lstat(await source(p.folder, p.path))).isDirectory()
    const { absolute } = await verify(p.folder, p.path, directory)
    if (p.version !== undefined) check((await documentAction('open', p)).version === p.version, changed)
    if (action === 'rename') {
      const target = await destination(p.folder, p.to ?? p.newPath)
      if (directory) await fs.rename(absolute, target)
      else await move(absolute, target)
    } else await recycle(absolute, directory)
  }
  return true
}
async function source(folder, key) {
  check(typeof key === 'string' && key.length < 4096 && key.split('/').every(allowed))
  const parts = key.split('/')
  const name = parts.pop()
  const { absolute } = await verify(folder, parts.join('/'), true)
  return path.join(absolute, name)
}

function createFiles({ push = () => {} } = {}) {
  let cache
  const saving = new Set()
  let mutations = Promise.resolve()
  const watches = watchers((folder) => {
    cache = undefined
    push({ event: 'files', folder })
  })
  async function files(action, p) {
    try {
      if (action === 'watch') {
        await verify(p.folder, '', true)
        return watches.watch(p.folder)
      }
      if (action === 'unwatch') return watches.unwatch(p.folder)
      if (['create', 'rename', 'delete'].includes(action)) {
        check(!saving.has(path.join(p.folder, p.path).toLowerCase()), 'A save is already in progress.')
        const run = mutations.then(() => mutate(action, p))
        mutations = run.catch(() => {})
        const result = await run
        cache = undefined
        return result
      }
      if (action === 'list') {
        if (p.refresh) cache = undefined
        const data = await entries(p.folder, p.path ?? '', 8000)
        data.items = await visible(p.folder, data.items)
        data.items.sort(
          (a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)
        )
        return data
      }
      if (action === 'search') {
        check(
          typeof p.query === 'string' && p.query.trim().length && p.query.length <= 150,
          'Enter a shorter path.'
        )
        await verify(p.folder, '', true)
        if (!cache || cache.folder !== p.folder || p.refresh) {
          const next = { folder: p.folder, promise: buildIndex(p.folder) }
          cache = next
          next.promise.catch(() => {
            if (cache === next) cache = undefined
          })
        }
        return search(await cache.promise, p.query)
      }
      check(['open', 'selection', 'save'].includes(action), 'Unknown file action.')
      if (action !== 'save') return await documentAction(action, p)
      const id = path.join(p.folder, p.path).toLowerCase()
      check(!saving.has(id), 'A save is already in progress.')
      saving.add(id)
      try {
        return await documentAction(action, p)
      } finally {
        saving.delete(id)
      }
    } catch (error) {
      if (error.code || error instanceof TypeError)
        throw new Error('Project item is unavailable. Refresh the folder and try again.')
      throw error
    }
  }
  files.close = watches.close
  return files
}
module.exports = { createFiles }
