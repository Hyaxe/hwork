const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { DatabaseSync } = require('node:sqlite')
const { formats } = require('./formats.cjs')
const { band } = require('./prices.cjs')

const chunkSize = 1024 * 1024
/** A line longer than this is an attachment. No usage line comes near it. */
const longest = 64 * 1024 * 1024
const guardSize = 64
const counters = ['input', 'output', 'cacheRead', 'cacheWrite', 'write1h', 'reasoning', 'band']
/** 48 bits: small rows, and a clash among a million requests is about one in five hundred. */
const hash = (key) => createHash('sha1').update(key).digest().readUIntBE(0, 6)
const digest = (bytes) => createHash('sha1').update(bytes).digest('hex')

/** Reuses one buffer, so a chunk is only valid until the next one. Codex compresses old sessions. */
async function* chunks(handle, start, compressed) {
  if (compressed) {
    yield* handle.createReadStream({ autoClose: false }).pipe(zlib.createZstdDecompress())
    return
  }
  const buffer = Buffer.allocUnsafe(chunkSize)
  for (let at = start; ;) {
    const { bytesRead } = await handle.read(buffer, 0, chunkSize, at)
    if (!bytesRead) return
    at += bytesRead
    yield buffer.subarray(0, bytesRead)
  }
}

/** Token counters found in the CLIs' own session files, kept after those files are deleted. */
function openStore(file) {
  const db = new DatabaseSync(file)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
  CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY,size INTEGER,mtime REAL,offset INTEGER,guard TEXT,state TEXT);
  CREATE TABLE IF NOT EXISTS names(id INTEGER PRIMARY KEY,name TEXT UNIQUE);
  CREATE TABLE IF NOT EXISTS entries(key INTEGER PRIMARY KEY,at INTEGER,provider INTEGER,model INTEGER,session INTEGER,
   folder INTEGER,speed TEXT,cost REAL,${counters.map((name) => name + ' INTEGER').join()});
  CREATE INDEX IF NOT EXISTS entry_time ON entries(at)`)
  const known = db.prepare('SELECT * FROM files WHERE path=?')
  const remember = db.prepare('INSERT OR REPLACE INTO files VALUES(?,?,?,?,?,?)')
  const addName = db.prepare('INSERT OR IGNORE INTO names(name) VALUES(?)')
  const getName = db.prepare('SELECT id FROM names WHERE name=?')
  const save = db.prepare(`INSERT INTO entries VALUES(${Array(8 + counters.length)
    .fill('?')
    .join()})
  ON CONFLICT(key) DO UPDATE SET speed=CASE speed WHEN 'standard' THEN excluded.speed ELSE speed END,
  cost=CASE WHEN cost IS NULL THEN excluded.cost ELSE max(cost,ifnull(excluded.cost,0)) END,
  ${counters.map((name) => `${name}=max(${name},excluded.${name})`).join()}`)
  const ids = new Map()
  function idOf(name) {
    if (!ids.has(name)) {
      addName.run(name)
      if (ids.size > 5000) ids.clear()
      ids.set(name, getName.get(name).id)
    }
    return ids.get(name)
  }
  function write(provider, rows, file) {
    db.exec('BEGIN')
    try {
      for (const row of rows)
        save.run(
          hash(row.key),
          row.at,
          provider,
          idOf(row.model),
          idOf(row.session),
          idOf(row.folder),
          row.speed,
          row.cost,
          ...counters.map((name) =>
            name === 'band' ? band(row.input + row.cacheRead + row.cacheWrite) : row[name]
          )
        )
      remember.run(...file)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      ids.clear()
      throw error
    }
  }

  /** Continues where the last read ended, unless the file was rewritten since. */
  async function resume(handle, row) {
    if (!row?.offset) return 0
    const guard = Buffer.alloc(Math.min(guardSize, row.offset))
    const { bytesRead } = await handle.read(guard, 0, guard.length, row.offset - guard.length)
    return bytesRead === guard.length && digest(guard) === row.guard ? row.offset : 0
  }
  async function readFile({ provider, file, size, mtime }, stopped) {
    const format = formats[provider]
    const row = known.get(file)
    if (row && row.size === size && row.mtime === mtime) return
    const compressed = file.endsWith('.zst')
    const handle = await fs.promises.open(file, 'r')
    try {
      const start = compressed ? 0 : await resume(handle, row)
      const state = (start && JSON.parse(row.state)) || format.state()
      const rows = []
      let offset = start
      let at = start
      let parts = []
      let length = 0
      const take = (line) => {
        if (line.length <= longest && format.wanted(line))
          rows.push(...format.read(line.toString('utf8'), state))
      }
      for await (const chunk of chunks(handle, start, compressed)) {
        if (stopped()) return
        let from = 0
        for (let end; (end = chunk.indexOf(10, from)) >= 0; from = end + 1) {
          const tail = chunk.subarray(from, end)
          if (!length) take(tail)
          else if (length + tail.length <= longest) take(Buffer.concat([...parts, tail]))
          parts = []
          length = 0
          offset = at + end + 1
        }
        // The last line may still be growing, so it is left for the next read.
        if (from < chunk.length) {
          length += chunk.length - from
          if (length <= longest) parts.push(Buffer.from(chunk.subarray(from)))
          else parts = []
        }
        at += chunk.length
      }
      if (compressed) offset = 0
      const guard = Buffer.alloc(Math.min(guardSize, offset))
      if (guard.length) await handle.read(guard, 0, guard.length, offset - guard.length)
      write(provider, rows, [file, size, mtime, offset, digest(guard), JSON.stringify(state)])
    } finally {
      await handle.close()
    }
  }

  async function list(folder, provider, since, found) {
    const entries = await fs.promises.readdir(folder, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      entries.map(async (entry) => {
        const file = path.join(folder, entry.name)
        if (entry.isDirectory()) return list(file, provider, since, found)
        if (!entry.isFile() || !/\.jsonl(\.zst)?$/.test(entry.name)) return
        const stats = await fs.promises.stat(file).catch(() => null)
        if (stats && stats.mtimeMs >= since)
          found.push({ provider, file, size: stats.size, mtime: stats.mtimeMs })
      })
    )
  }
  /** Reads what changed since `since`, newest first, so the days people look at fill in first. */
  async function scan(roots, since, { progress = () => {}, stopped = () => false } = {}) {
    const found = []
    for (const { provider, folder } of roots) await list(folder, provider, since, found)
    const changed = found
      .filter(({ file, size, mtime }) => {
        const row = known.get(file)
        return !row || row.size !== size || row.mtime !== mtime
      })
      .sort((a, b) => b.mtime - a.mtime)
    let failed = 0
    for (const [index, item] of changed.entries()) {
      if (stopped()) break
      progress(index, changed.length)
      await readFile(item, stopped).catch(() => failed++)
    }
    return { files: found.length, failed }
  }

  const providers = () =>
    db
      .prepare('SELECT DISTINCT provider FROM entries')
      .all()
      .map((row) => row.provider)
  /** Requests of one quarter hour that are priced alike, added up. Time zones never cut a quarter hour. */
  const cells = (from, to) =>
    db
      .prepare(
        `SELECT e.at/900000*900000 AS at,provider,m.name AS model,s.name AS thread,f.name AS folder,speed,band,sum(cost) AS cost,
   count(*) AS turns,${counters
     .filter((name) => name !== 'band')
     .map((name) => `sum(${name}) AS ${name}`)
     .join()}
   FROM entries e JOIN names m ON m.id=e.model JOIN names s ON s.id=e.session JOIN names f ON f.id=e.folder
   WHERE e.at>=? AND e.at<=? GROUP BY e.at/900000,provider,e.model,e.session,e.folder,speed,band,cost IS NULL`
      )
      .iterate(from, to)
  return { scan, cells, providers, close: () => db.close() }
}
module.exports = { openStore }
