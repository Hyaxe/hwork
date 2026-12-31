const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
function library(store) {
  store.exec(
    'CREATE TABLE IF NOT EXISTS schemas(profile TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,data TEXT NOT NULL)'
  )
  if (
    !store
      .prepare('PRAGMA table_info(queries)')
      .all()
      .some((c) => c.name === 'meta')
  )
    store.exec("ALTER TABLE queries ADD COLUMN meta TEXT DEFAULT '{}'")
  store.exec('CREATE INDEX IF NOT EXISTS library_profile_time ON queries(profile,time DESC)')
  const rows = (id) =>
    store
      .prepare(
        'SELECT id,title,sql,time,meta FROM queries WHERE profile=? ORDER BY time DESC,rowid DESC'
      )
      .all(id)
      .map(({ meta, ...q }) => ({ folder: '', tags: [], favorite: false, ...q, ...JSON.parse(meta) }))
  function tables(id) {
    return JSON.parse(store.prepare('SELECT data FROM schemas WHERE profile=?').get(id)?.data || '[]')
  }
  let index = [],
    version = -1
  function search(text) {
    const term = String(text || '')
      .trim()
      .toLowerCase()
    const current = store.prepare('SELECT total_changes() AS n').get().n
    if (current !== version) {
      index = []
      rebuild()
      version = current
    }
    const matches = []
    for (const { item, name, extra, boost } of index) {
      const score =
        name === term
          ? 100
          : name.startsWith(term)
            ? 80
            : name.includes(term)
              ? 60
              : extra.includes(term)
                ? 25
                : 0
      if (score) matches.push({ item, score: score + boost })
    }
    return matches
      .sort((a, b) => b.score - a.score)
      .slice(0, 100)
      .map((m) => m.item)
  }
  function rebuild() {
    function add(item, extra = '', boost = 0) {
      index.push({ item, name: item.title.toLowerCase(), extra: extra.toLowerCase(), boost })
    }
    for (const { id, data } of store.prepare('SELECT id,data FROM profiles').all()) {
      add({ id, kind: 'connection', title: JSON.parse(data).name }, '', 10)
      for (const q of rows(id))
        add(
          {
            id,
            kind: q.title ? 'saved' : 'history',
            title: q.title || q.sql.slice(0, 100),
            sql: q.sql,
            key: q.id
          },
          [q.sql, q.folder, ...q.tags].join(' '),
          q.favorite ? 15 : q.title ? 8 : 0
        )
      for (const t of tables(id)) {
        const base = { id, table: t.name, schema: t.schema }
        add({ ...base, kind: 'table', title: t.name }, t.schema, 5)
        for (const c of t.columns)
          add({ ...base, kind: 'column', title: c.name, column: c.name }, t.name)
      }
    }
  }
  function save(id, input) {
    const { title, sql } = input
    if (!title?.trim() || title.length > 128 || !sql?.trim() || sql.length > 64000)
      throw Error('Provide a title and SQL.')
    const existing = input.key
      ? store
          .prepare('SELECT id FROM queries WHERE profile=? AND id=? AND title IS NOT NULL')
          .get(id, input.key)
      : store.prepare('SELECT id FROM queries WHERE profile=? AND title=?').get(id, title.trim())
    const key = existing?.id || randomUUID()
    const meta = {
      folder: String(input.folder || '').slice(0, 100),
      tags: Array.isArray(input.tags) ? input.tags.slice(0, 30).map((t) => String(t).slice(0, 80)) : [],
      favorite: input.favorite === true
    }
    store
      .prepare('INSERT OR REPLACE INTO queries VALUES(?,?,?,?,?,?)')
      .run(key, id, title.trim(), sql, Date.now(), JSON.stringify(meta))
    return key
  }
  function record(id, sql) {
    store
      .prepare('INSERT INTO queries(id,profile,title,sql,time) VALUES(?,?,NULL,?,?)')
      .run(randomUUID(), id, sql, Date.now())
    store
      .prepare(
        'DELETE FROM queries WHERE profile=? AND title IS NULL AND id NOT IN (SELECT id FROM queries WHERE profile=? AND title IS NULL ORDER BY time DESC,rowid DESC LIMIT 100)'
      )
      .run(id, id)
  }
  return { rows, tables, search, save, record }
}
function page(result, input) {
  const total = result.rows.length
  const index = input.sort?.column
  if (Number.isInteger(index) && index >= 0 && index < result.columns.length) {
    const collator = new Intl.Collator('en', { numeric: true })
    result.rows.sort(
      (a, b) =>
        (input.sort.desc ? -1 : 1) *
        (typeof a[index] === 'number' && typeof b[index] === 'number'
          ? a[index] - b[index]
          : collator.compare(String(a[index]), String(b[index])))
    )
  }
  const size = Math.min(1000, Math.max(1, Math.floor(input.pageSize) || 1000)),
    start = Math.max(0, Math.floor(input.page) || 0) * size
  return { ...result, total, rows: result.rows.slice(start, start + size) }
}
async function exportRows({ columns, rows, format }, ui) {
  if (!['csv', 'json'].includes(format) || !Array.isArray(rows) || !Array.isArray(columns))
    throw Error('Invalid export.')
  const file = await ui.pick({
    kind: 'save',
    title: 'Export results',
    extensions: [format],
    name: 'results.' + format
  })
  if (!file) return false
  const csv = (value) => {
    let text = String(value ?? '')
    if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text
    return '"' + text.replaceAll('"', '""') + '"'
  }
  const names = new Set()
  const keys = columns.map((c) => {
    let key = String(c)
    while (names.has(key)) key += '_'
    names.add(key)
    return key
  })
  const data =
    format === 'csv'
      ? [columns, ...rows].map((row) => row.map(csv).join(',')).join('\r\n')
      : JSON.stringify(
          rows.map((row) => Object.fromEntries(keys.map((c, i) => [c, row[i]]))),
          null,
          2
        )
  await fs.promises.writeFile(file, data, { flag: 'wx' })
  return true
}
module.exports = { library, page, exportRows }
