const fs = require('node:fs')
const path = require('node:path')
const { pipeline } = require('node:stream/promises')
const { Transform, Readable } = require('node:stream')

const transferLimit = 64 * 1024 * 1024
const logLimit = 32 * 1024
const previewLimit = 128 * 1024

function remotePath(value) {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.length > 2048 ||
    /[\x00-\x1f\\]/.test(value) ||
    value.split('/').some((part) => part === '..' || part === '.')
  ) {
    throw new Error('Choose an absolute remote path.')
  }
  return path.posix.normalize(value).replace(/\/$/, '') || '/'
}

function logPath(value) {
  if (typeof value !== 'string' || !/^\/var\/log\/[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.log$/.test(value))
    throw new Error('Choose a .log file directly under /var/log.')
  return remotePath(value)
}

function invoke(sftp, method, ...args) {
  return new Promise((resolve, reject) =>
    sftp[method](...args, (error, result) => (error ? reject(error) : resolve(result)))
  )
}

async function stat(sftp, file) {
  const entry = await invoke(sftp, 'lstat', file)
  if (!entry.isFile() || !Number.isSafeInteger(entry.size) || entry.size < 0)
    throw new Error('Only regular files are supported.')
  return entry
}

async function listFiles(sftp, directory) {
  const folder = await invoke(sftp, 'realpath', directory ? remotePath(directory) : '.')
  remotePath(folder)
  const rows = await invoke(sftp, 'readdir', folder)
  const entries = rows
    .filter(
      (row) =>
        !/[/\\\x00-\x1f]/.test(row.filename) &&
        row.filename !== '.' &&
        row.filename !== '..' &&
        row.filename &&
        (row.attrs.isDirectory() || row.attrs.isFile() || row.attrs.isSymbolicLink())
    )
    .map((row) => ({
      name: row.filename,
      folder: row.attrs.isDirectory(),
      size: row.attrs.size,
      modified: row.attrs.mtime == null ? undefined : row.attrs.mtime * 1000,
      mode: row.attrs.mode,
      symlink: row.attrs.isSymbolicLink()
    }))
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
  return { folder, entries: entries.slice(0, 2000), partial: entries.length > 2000 }
}

async function textFile(sftp, key, logs) {
  const file = logs ? logPath(key) : remotePath(key)
  if (logs && (await invoke(sftp, 'realpath', file)) !== file)
    throw new Error('Log aliases are not supported.')
  const entry = await stat(sftp, file)
  const limit = logs ? logLimit : previewLimit
  const start = logs ? Math.max(0, entry.size - limit) : 0
  const length = Math.min(limit, entry.size)
  if (!length) return ''
  const data = []
  let size = 0
  const stream = sftp.createReadStream(file, { start, end: start + length - 1 })
  // It closes its handle after the last byte. Losing the connection by then is no reason to crash.
  stream.on('error', () => {})
  for await (const chunk of stream) {
    if (size + chunk.length > limit) throw new Error('File exceeds the preview limit.')
    data.push(chunk)
    size += chunk.length
  }
  const text = Buffer.concat(data).toString('utf8')
  if (text.includes('\0')) throw new Error('Binary files cannot be previewed.')
  return text
}

async function removeTree(sftp, file) {
  const parent = path.posix.dirname(file)
  if (file === '/' || (await invoke(sftp, 'realpath', parent)) !== parent)
    throw Error('Cannot delete through a folder alias.')
  const entry = await invoke(sftp, 'lstat', file)
  if (!entry.isDirectory()) return invoke(sftp, 'unlink', file)
  if ((await invoke(sftp, 'realpath', file)) !== file) throw Error('Folder changed during deletion.')
  for (const { filename } of await invoke(sftp, 'readdir', file)) {
    if (filename === '.' || filename === '..') continue
    await removeTree(sftp, childPath(file, filename))
  }
  await invoke(sftp, 'rmdir', file)
}

function childPath(folder, name) {
  if (typeof name !== 'string' || !name || /[\\/]/.test(name) || name === '.' || name === '..')
    throw Error('Invalid file name.')
  return remotePath(path.posix.join(folder, name))
}

function dropped(data) {
  if (
    typeof data !== 'string' ||
    data.length > 5592408 ||
    data.length % 4 ||
    /[^A-Za-z0-9+/=]/.test(data)
  )
    throw Error('Choose a base64 file up to 4 MiB.')
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length > 4 * 1024 * 1024 || bytes.toString('base64') !== data)
    throw Error('Choose a base64 file up to 4 MiB.')
  return bytes
}

function* chunks(buffer) {
  for (let i = 0; i < buffer.length; i += 65536) yield buffer.subarray(i, i + 65536)
}

function bounded(total, progress) {
  let bytes = 0
  return new Transform({
    transform(chunk, encoding, callback) {
      bytes += chunk.length
      if (bytes > transferLimit) callback(new Error('Transfer exceeds 64 MiB.'))
      else {
        progress(bytes, total)
        callback(null, chunk)
      }
    }
  })
}

async function transfer(sftp, directory, upload, label, ui, data, progress) {
  const remote = remotePath(directory)
  if (upload) {
    let source, size, target
    if (data.data !== undefined || data.name !== undefined) {
      target = childPath(remote, data.name)
      const bytes = dropped(data.data)
      size = bytes.length
      source = () => Readable.from(chunks(bytes))
    } else {
      const local = await ui.pick({ kind: 'file', title: 'Upload to ' + label + ' ' + remote })
      if (!local) return false
      const info = await fs.promises.lstat(local)
      if (!info.isFile() || info.size > transferLimit)
        throw new Error('Choose a regular file up to 64 MiB.')
      target = childPath(remote, path.basename(local))
      size = info.size
      source = () => fs.createReadStream(local)
    }
    if (
      !(await ui.confirm({
        title: 'Upload ' + path.posix.basename(target) + '?',
        detail: label + ' ' + target,
        confirm: 'Upload'
      }))
    )
      return false
    progress(0, size)
    await pipeline(
      source(),
      bounded(size, progress),
      sftp.createWriteStream(target, { flags: 'wx', mode: 0o600 })
    )
  } else {
    const entry = await stat(sftp, remote)
    if (entry.size > transferLimit) throw new Error('Choose a file up to 64 MiB.')
    const local = await ui.pick({
      kind: 'save',
      title: 'Download from ' + label + ' ' + remote,
      name: path.posix.basename(remote)
    })
    if (!local) return false
    await pipeline(
      sftp.createReadStream(remote),
      bounded(entry.size, progress),
      fs.createWriteStream(local, { flags: 'wx', mode: 0o600 })
    )
  }
  return true
}
module.exports = { removeTree, invoke, stat, remotePath, listFiles, logPath, textFile, transfer }
