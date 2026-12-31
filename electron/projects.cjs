const fs = require('node:fs/promises')
const path = require('node:path')

function check(condition, message = 'Invalid request') {
  if (!condition) throw new Error(message)
}

/** Where projects usually keep their icon. Adapted from H3 Code's ProjectFaviconResolver (MIT). */
const candidates = [
  'favicon.svg',
  'favicon.ico',
  'favicon.png',
  'public/favicon.svg',
  'public/favicon.ico',
  'public/favicon.png',
  'static/favicon.svg',
  'static/favicon.ico',
  'static/favicon.png',
  'app/favicon.ico',
  'app/favicon.png',
  'app/icon.svg',
  'app/icon.png',
  'app/icon.ico',
  'src/favicon.ico',
  'src/favicon.svg',
  'src/app/favicon.ico',
  'src/app/icon.svg',
  'src/app/icon.png',
  'assets/icon.svg',
  'assets/icon.png',
  'assets/logo.svg',
  'assets/logo.png',
  '.idea/icon.svg',
  'web/favicon.png'
]
const types = { '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }
const maxIcon = 128 * 1024
const maxPicture = 256 * 1024
const keep = 10 * 60000

/** The icon a folder brings along, as a data URL. Links that lead out of the folder are ignored. */
async function findIcon(folder) {
  const root = await fs.realpath(folder)
  for (const name of candidates) {
    try {
      const file = await fs.realpath(path.join(root, name))
      const relative = path.relative(root, file)
      if (relative.startsWith('..') || path.isAbsolute(relative)) continue
      const info = await fs.stat(file)
      if (!info.isFile() || !info.size || info.size > maxIcon) continue
      const data = await fs.readFile(file)
      return 'data:' + types[path.extname(name)] + ';base64,' + data.toString('base64')
    } catch {
      continue
    }
  }
  return null
}

/** Names, colours and pictures of registered projects. The folders themselves are never written to. */
function createProjects(db, { folders, busy, archive }) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS project_details(folder TEXT PRIMARY KEY, name TEXT, hue INTEGER, picture TEXT)'
  )
  const icons = new Map()
  async function icon(folder) {
    const known = icons.get(folder)
    if (known && Date.now() - known.at < keep) return known.value
    const value = await findIcon(folder).catch(() => null)
    icons.set(folder, { at: Date.now(), value })
    return value
  }
  async function describe(folder) {
    const row = db.prepare('SELECT * FROM project_details WHERE folder=?').get(folder)
    const found = await icon(folder)
    return {
      folder,
      name: row?.name ?? '',
      hue: row?.hue ?? null,
      /** null follows the folder's own icon and '' always shows the initials. */
      picture: row?.picture ?? null,
      icon: found,
      missing: !(await fs.stat(folder).catch(() => null))?.isDirectory()
    }
  }
  return async function invoke(p) {
    if (p.op === 'list') {
      if (p.refresh) icons.clear()
      return Promise.all(folders().map(describe))
    }
    check(folders().includes(p.folder), 'Choose a registered project')
    if (p.op === 'edit') {
      const old = db.prepare('SELECT * FROM project_details WHERE folder=?').get(p.folder) ?? {}
      const next = { name: old.name ?? null, hue: old.hue ?? null, picture: old.picture ?? null }
      if (p.name !== undefined) {
        check(typeof p.name === 'string' && p.name.trim().length <= 60, 'Use at most 60 characters.')
        next.name = p.name.trim() || null
      }
      if (p.hue !== undefined) {
        check(p.hue === null || (Number.isInteger(p.hue) && p.hue >= 0 && p.hue < 360))
        next.hue = p.hue
      }
      if (p.picture !== undefined) {
        check(
          p.picture === null ||
            p.picture === '' ||
            (typeof p.picture === 'string' &&
              p.picture.length <= maxPicture &&
              /^data:image\/(png|webp|jpeg);base64,[a-z\d+/]+={0,2}$/i.test(p.picture)),
          'Choose a PNG, JPEG or WebP picture under 256 KB.'
        )
        next.picture = p.picture
      }
      db.prepare('INSERT OR REPLACE INTO project_details VALUES (?,?,?,?)').run(
        p.folder,
        next.name,
        next.hue,
        next.picture
      )
      return describe(p.folder)
    }
    check(p.op === 'remove', 'Unknown project action')
    const threads = db
      .prepare('SELECT id FROM threads WHERE folder=? AND archived=0')
      .all(p.folder)
      .map((row) => row.id)
    check(!threads.some(busy), 'Stop the active turns of this project first.')
    for (const id of threads) archive(id)
    // Its name, picture and links stay, so adding the folder again brings them back.
    db.prepare('DELETE FROM projects WHERE folder=?').run(p.folder)
    icons.delete(p.folder)
    return { archived: threads.length }
  }
}

module.exports = { createProjects, findIcon }
