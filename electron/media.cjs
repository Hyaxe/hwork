const fs = require('node:fs/promises')
const { createReadStream } = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const maxImage = 50 * 1024 * 1024
const types = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac'
}
const network = /^[/\\]{2}/

function check(condition) {
  if (!condition) throw Error('Media not available.')
}

/** Opening a network path would send Windows credentials to that host, so links are read before they are followed. */
async function local(file) {
  check(!network.test(file) && !/\p{Cc}/u.test(file))
  const { root } = path.parse(file)
  check(process.platform !== 'win32' || /^[a-z]:\\$/i.test(root))
  check(process.platform !== 'win32' || !file.slice(root.length).includes(':'))
  let current = root
  for (const part of file.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    if ((await fs.lstat(current)).isSymbolicLink()) check(!network.test(await fs.readlink(current)))
  }
  const real = await fs.realpath(file)
  check(!network.test(real))
  return real
}

/** The paths a model may mean: written as they are, percent-encoded, or in Git Bash form. */
function candidates(source, folder) {
  const list = [source]
  try {
    list.push(decodeURIComponent(source))
  } catch {}
  return [...new Set(list)].map((text) => {
    let file = text.replace(/^file:\/\/(?:localhost)?(?=\/)/i, '')
    if (process.platform === 'win32')
      file = file.replace(/^\/([a-z]):(?=[/\\])/i, '$1:').replace(/^\/([a-z])(?=\/)/i, '$1:')
    if (/^~[/\\]/.test(file)) file = path.join(os.homedir(), file.slice(2))
    // Checked before resolving: "\\host\share" must not become a path at all.
    check(!network.test(file))
    if (path.isAbsolute(file)) return path.resolve(file)
    check(folder)
    return path.resolve(folder, file)
  })
}

/** Finds a picture, video or sound a message points to. The extension of the real file decides its type. */
async function find(source, folder) {
  check(typeof source === 'string' && source && source.length <= 4096)
  for (const file of candidates(source, folder)) {
    try {
      const real = await local(file)
      const type = types[path.extname(real).toLowerCase()]
      const st = await fs.stat(real)
      check(type && st.isFile() && st.size > 0)
      check(!type.startsWith('image/') || st.size <= maxImage)
      return { file: real, type, size: st.size }
    } catch {}
  }
  check(false)
}

/** The part of the file a player asked for. Null when the header makes no sense for this size. */
function slice(header, size) {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header) ?? []
  if (!from && !to) return null
  const start = from ? +from : Math.max(0, size - +to)
  const end = from && to ? Math.min(+to, size - 1) : size - 1
  return start <= end ? { start, end } : null
}

/** The same for a file on a connected server. `open` checks the path and holds an SFTP channel until `close`. */
async function findRemote(server, file, open) {
  check(server && typeof file === 'string')
  const type = types[path.posix.extname(file).toLowerCase()]
  check(type)
  const remote = await open(server, file)
  if (remote.size > 0 && (!type.startsWith('image/') || remote.size <= maxImage))
    return { ...remote, type }
  remote.close()
  check(false)
}

/**
 * Answers GET /media?thread=&path= and GET /media?server=&path= for the interface of this profile only.
 */
async function serve(req, res, folderOf, openRemote) {
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin') return res.writeHead(403).end()
  const query = new URL(req.url, 'http://localhost').searchParams
  let media
  try {
    const thread = query.get('thread')
    media = query.has('server')
      ? await findRemote(query.get('server'), query.get('path'), openRemote)
      : await find(query.get('path'), thread ? folderOf(thread) : '')
  } catch {
    return res.writeHead(404).end()
  }
  if (media.close) {
    if (res.destroyed) return media.close()
    res.on('close', media.close)
  }
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  // An SVG opened on its own is a document. This keeps it a picture.
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
  )
  res.setHeader('Content-Type', media.type)
  res.setHeader('Accept-Ranges', 'bytes')
  const { range } = req.headers
  const part = range ? slice(range, media.size) : { start: 0, end: media.size - 1 }
  if (!part) return res.writeHead(416, { 'Content-Range': 'bytes */' + media.size }).end()
  res.setHeader('Content-Length', part.end - part.start + 1)
  if (range) {
    res.statusCode = 206
    res.setHeader('Content-Range', `bytes ${part.start}-${part.end}/${media.size}`)
  }
  if (req.method === 'HEAD') return res.end()
  const stream = media.read ? media.read(part) : createReadStream(media.file, part)
  // Players drop the connection whenever they seek.
  res.on('close', () => stream.destroy())
  stream.on('error', () => res.destroy()).pipe(res)
}
module.exports = { find, serve }
