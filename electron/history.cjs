const { DatabaseSync } = require('node:sqlite')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const sources = new WeakMap()
const v2 = 'orchestration_v2_projection_'
const legacy = 'projection_'
const maxThreads = 20000
const maxMessages = 20000

function identify(file) {
  if (!path.isAbsolute(file) || /^[/\\]{2}/.test(file)) throw new Error('Choose a local SQLite backup.')
  const stat = fs.statSync(file, { bigint: true })
  if (!stat.isFile()) throw new Error('Choose a SQLite file.')
  return [stat.dev, stat.ino, stat.birthtimeNs].join(':')
}

function columns(db, name) {
  return new Set(
    db
      .prepare('PRAGMA table_info(' + name + ')')
      .all()
      .map((x) => x.name)
  )
}

function projection(db, prefix, tables, includeArchived) {
  const name = prefix + 'threads'
  if (!tables.has(name)) return null
  const fields = columns(db, name)
  const provider = ['provider', 'provider_kind', 'provider_instance_id', 'model_selection_json'].find(
    (key) => fields.has(key)
  )
  const projectId = fields.has('project_id') ? 't.project_id' : "''"
  const projects = tables.has('projection_projects') ? 'projection_projects' : prefix + 'projects'
  const joined = fields.has('project_id') && tables.has(projects)
  const projectFields = joined ? columns(db, projects) : new Set()
  const filters = ['t.deleted_at IS NULL']
  const archived = []
  if (fields.has('archived_at')) archived.push('t.archived_at IS NOT NULL')
  if (joined) {
    filters.push('p.deleted_at IS NULL')
    if (projectFields.has('archived_at')) archived.push('p.archived_at IS NOT NULL')
  }
  if (prefix === legacy && tables.has(v2 + 'threads')) {
    filters.push(
      'NOT EXISTS (SELECT 1 FROM ' + v2 + 'threads current WHERE current.thread_id=t.thread_id)'
    )
  }
  const archivedExpr = archived.length ? '(' + archived.join(' OR ') + ')' : '0'
  if (!includeArchived) filters.push('NOT ' + archivedExpr)
  const label = projectFields.has('title') ? 'substr(p.title,1,120)' : "''"
  const join = joined ? ' JOIN ' + projects + ' p ON p.project_id=t.project_id' : ''
  return (
    'SELECT t.thread_id AS id,substr(t.title,1,120) AS title,t.updated_at AS updated,' +
    projectId +
    ' AS projectId,' +
    (provider ? 'substr(t.' + provider + ',1,2048)' : "''") +
    ' AS provider,' +
    label +
    ' AS project,' +
    archivedExpr +
    ' AS archived FROM ' +
    name +
    ' t' +
    join +
    ' WHERE ' +
    filters.join(' AND ')
  )
}

function scan(db, tables, source) {
  const result = []
  source.entries.clear()
  let supported = false
  for (const prefix of [v2, legacy]) {
    const sql = projection(db, prefix, tables, source.archived)
    if (!sql) continue
    supported = true
    const rows = db
      .prepare(sql + ' ORDER BY t.updated_at DESC,t.thread_id LIMIT ?')
      .iterate(maxThreads + 1)
    for (const row of rows) {
      if (result.length >= maxThreads) throw new Error('This backup exceeds the 20,000 thread limit.')
      if (
        typeof row.id !== 'string' ||
        row.id.length > 1024 ||
        typeof row.projectId !== 'string' ||
        row.projectId.length > 1024
      )
        throw new Error('Unsupported H3 identifiers.')
      const key = randomUUID()
      const title = String(row.title || 'Imported').slice(0, 120)
      source.entries.set(key, {
        id: row.id,
        title,
        prefix,
        projectId: row.projectId,
        archived: !!row.archived
      })
      result.push({
        key,
        title,
        project: String(row.project || row.projectId || 'No project').slice(0, 120),
        archived: !!row.archived,
        updated: Date.parse(row.updated) || 0
      })
    }
  }
  if (!supported) throw new Error('No supported H3 conversation tables found.')
  return result.sort((a, b) => b.updated - a.updated)
}

function decode(row, modern) {
  // SQLite text ends at a NUL, so the body arrives as bytes and NULs are left out.
  const body = row.body && new TextDecoder().decode(row.body)
  if (typeof body !== 'string' || body.length > 4_000_000)
    throw new Error('Unsupported or oversized message.')
  if (!modern) return body.replaceAll('\0', '')
  let value
  try {
    value = JSON.parse(body)
  } catch {
    throw new Error('Invalid H3 message data.')
  }
  if (row.role === 'user' && value?.createdBy != null && value.createdBy !== 'user') return ''
  const text = value?.text ?? value?.message?.text ?? value?.content
  if (typeof text !== 'string') throw new Error('Unsupported H3 message format.')
  return text.replaceAll('\0', '')
}

function messages(db, tables, entry) {
  const modern = entry.prefix === v2
  const table = entry.prefix + (modern ? 'messages' : 'thread_messages')
  if (!tables.has(table)) throw new Error('Missing H3 messages.')
  const fields = columns(db, table)
  const filters = ['thread_id=?', "role IN ('user','assistant')"]
  if (fields.has('deleted_at')) filters.push('deleted_at IS NULL')
  for (const f of ['streaming', 'is_streaming']) if (fields.has(f)) filters.push(f + '=0')
  const key = fields.has('message_id') ? 'message_id' : 'rowid'
  const body = modern ? 'payload_json' : 'text'
  return db
    .prepare(
      'SELECT ' +
        key +
        ' AS mid,role,created_at,substr(CAST(' +
        body +
        ' AS BLOB),1,16000004) AS body FROM ' +
        table +
        ' WHERE ' +
        filters.join(' AND ') +
        ' ORDER BY created_at,rowid LIMIT ?'
    )
    .iterate(entry.id, maxMessages + 1)
}

function copy(target, db, tables, source, entry, create, folder) {
  const sql = projection(db, entry.prefix, tables, source.archived)
  const now = sql && db.prepare(sql + ' AND t.thread_id=?').get(entry.id)
  if (!now || now.projectId !== entry.projectId || !!now.archived !== entry.archived)
    throw new Error('Thread is no longer available. Refresh the list.')
  if (
    typeof folder !== 'string' ||
    (folder && !target.prepare('SELECT 1 FROM projects WHERE folder=?').get(folder))
  )
    throw new Error('Choose a registered destination folder.')
  target.exec(
    'CREATE TABLE IF NOT EXISTS h3_imports(project TEXT, source TEXT, thread TEXT UNIQUE, messages INTEGER, digest TEXT, PRIMARY KEY(project,source))'
  )
  const existing = target
    .prepare(
      'SELECT i.*,t.folder,t.archived FROM h3_imports i JOIN threads t ON t.id=i.thread WHERE project=? AND source=?'
    )
    .get(entry.projectId, entry.id)
  if (existing && existing.folder !== folder)
    throw new Error('Already imported into a different destination.')
  target.exec('BEGIN')
  try {
    let kind = now.provider
    try {
      const selection = JSON.parse(kind)
      kind = selection.provider ?? selection.providerInstanceId ?? kind
    } catch {}
    const key = String(kind).toLowerCase().split(':')[0]
    const provider = Math.max(
      0,
      require('./providers/registry.cjs').names.findIndex(
        (name) => name.toLowerCase() === (key === 'claudeagent' ? 'claude' : key)
      )
    )
    const id = existing?.thread ?? create(folder, provider, entry.title)
    const insert = target.prepare(
      "INSERT INTO turns (id,thread,task,provider,prompt,text,step,tokens,error,started,finished) VALUES (?,?,0,?,?,?,'Imported',0,'',?,?)"
    )
    let count = 0,
      bytes = 0,
      processed = 0,
      last = 0
    const previous = existing?.messages ?? 0
    const digest = createHash('sha256')
    for (const row of messages(db, tables, entry)) {
      if (++processed > maxMessages) throw new Error('This thread exceeds the 20,000 message limit.')
      const text = decode(row, entry.prefix === v2)
      if (!text.trim()) continue
      bytes += Buffer.byteLength(text)
      if (bytes > 32 * 1024 * 1024) throw new Error('This thread exceeds the 32 MiB text limit.')
      digest.update(JSON.stringify([row.mid, row.role, row.created_at, text]))
      count++
      if (count === previous && digest.copy().digest('hex') !== existing.digest)
        throw new Error('Imported history changed. Kept the previous copy.')
      if (count <= previous) continue
      const at = Date.parse(row.created_at) || Date.now()
      last = Math.max(last, at)
      insert.run(
        randomUUID(),
        id,
        provider,
        row.role === 'user' ? text : '',
        row.role === 'assistant' ? text : '',
        at,
        at
      )
    }
    if (!count) throw new Error('No completed text messages.')
    if (count < previous) throw new Error('Backup is older than the previous import.')
    if (!existing)
      target
        .prepare('UPDATE threads SET archived=?, updated=? WHERE id=?')
        .run(+entry.archived, last, id)
    else if (count > previous)
      target.prepare('UPDATE threads SET updated=max(updated,?) WHERE id=?').run(last, id)
    target
      .prepare('INSERT OR REPLACE INTO h3_imports VALUES(?,?,?,?,?)')
      .run(entry.projectId, entry.id, id, count, digest.digest('hex'))
    target.exec('COMMIT')
    return { id, archived: existing ? !!existing.archived : entry.archived, added: count - previous }
  } catch (error) {
    target.exec('ROLLBACK')
    throw error
  }
}

async function importHistory(target, host, create, p = {}) {
  let source = sources.get(target)
  if (p.release) {
    if (source?.token === p.release) sources.delete(target)
    return
  }
  if (!p.key && !p.rescan) {
    const file = await host.pick('openFile', ['db', 'sqlite', 'sqlite3'])
    if (!file) return p.catalog ? null : []
    source = { file, token: randomUUID(), identity: identify(file), entries: new Map() }
    sources.set(target, source)
  }
  if (!source || (p.rescan && p.rescan !== source.token))
    throw new Error('Choose a history file first.')
  if (source.identity !== identify(source.file))
    throw new Error('The backup file changed. Choose it again.')
  const db = new DatabaseSync(source.file, { readOnly: true, allowExtension: false })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN')
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((row) => row.name)
    )
    if (!p.key) {
      source.archived = p.includeArchived === true
      const items = scan(db, tables, source)
      return p.catalog ? { items, token: source.token, name: path.basename(source.file) } : items
    }
    const entry = source.entries.get(p.key)
    if (!entry) throw new Error('Invalid selection.')
    const result = copy(target, db, tables, source, entry, create, p.folder ?? '')
    return p.details ? result : result.id
  } finally {
    db.close()
  }
}
module.exports = { importHistory }
