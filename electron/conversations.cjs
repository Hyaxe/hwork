const { randomUUID } = require('node:crypto')
const { setImmediate: yieldToUI } = require('node:timers/promises')

function conversations(db, create) {
  db.exec(`CREATE TABLE IF NOT EXISTS thread_meta(thread TEXT PRIMARY KEY, pinned INTEGER DEFAULT 0,parent TEXT,origin TEXT);
 CREATE TABLE IF NOT EXISTS copied_turns(id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS isolated_turns(id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS context_starts(thread TEXT PRIMARY KEY, turn TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS thread_turns ON turns(thread);`)
  const payload = db.prepare(
    'SELECT coalesce((SELECT length(attachments) FROM turn_info WHERE turn=?),0)+coalesce((SELECT sum(length(data)) FROM turn_items WHERE turn=?),0) AS size'
  )
  let generation = 0
  function locate(id, turn) {
    const row = db.prepare('SELECT rowid AS seq,* FROM turns WHERE thread=? AND id=?').get(id, turn)
    if (!row) throw new Error('Message not found in this thread.')
    return row
  }
  function page(id, anchor, direction) {
    let order = 'DESC',
      where = '',
      params = [id]
    if (anchor) {
      const pos = locate(id, anchor).seq
      if (direction === 'newer') {
        order = 'ASC'
        where = ' AND rowid>?'
        params.push(pos)
      } else if (direction === 'older') {
        where = ' AND rowid<?'
        params.push(pos)
      } else {
        where = ' AND rowid<=?'
        params.push(pos)
      }
    }
    const history = []
    let bytes = 0
    for (const row of db
      .prepare(
        'SELECT rowid AS seq,* FROM turns WHERE thread=?' +
          where +
          ' ORDER BY rowid ' +
          order +
          ' LIMIT 200'
      )
      .iterate(...params)) {
      history.push(row)
      bytes += row.text.length + row.prompt.length + payload.get(row.id, row.id).size
      if (bytes > 1500000) break
    }
    if (order === 'DESC') history.reverse()
    const bounds = db
      .prepare('SELECT min(rowid) AS first,max(rowid) AS last FROM turns WHERE thread=?')
      .get(id)
    const meta = db.prepare('SELECT pinned,parent,origin FROM thread_meta WHERE thread=?').get(id)
    return {
      history,
      older: bounds.first < history[0]?.seq,
      newer: bounds.last > history.at(-1)?.seq,
      ...meta
    }
  }
  function fork(t, turn) {
    const end = locate(t.id, turn)
    if (!end.finished || end.task || !['Done', 'Imported'].includes(end.step))
      throw new Error('Choose a completed message.')
    db.exec('BEGIN IMMEDIATE')
    try {
      const id = create(t.folder, end.provider, ('Fork · ' + t.title).slice(0, 120))
      const insert = db.prepare("INSERT INTO turns VALUES(?,?,0,?,?,?,?,0,'',?,?)")
      const start =
        db
          .prepare(
            'SELECT rowid AS seq FROM turns WHERE id=(SELECT turn FROM context_starts WHERE thread=?)'
          )
          .get(t.id)?.seq ?? 0
      let before
      for (const row of db
        .prepare(
          "SELECT rowid AS seq,* FROM turns WHERE thread=? AND rowid<=? AND task=0 AND finished IS NOT NULL AND step IN ('Done','Imported') ORDER BY rowid"
        )
        .iterate(t.id, end.seq)) {
        const copy = randomUUID()
        if (row.seq <= start) before = copy
        insert.run(copy, id, row.provider, row.prompt, row.text, row.step, row.started, row.finished)
        db.prepare('INSERT INTO turn_profiles SELECT ?,profile FROM turn_profiles WHERE id=?').run(
          copy,
          row.id
        )
        db.prepare(
          'INSERT INTO turn_info SELECT ?,model,effort,attachments,NULL FROM turn_info WHERE turn=?'
        ).run(copy, row.id)
        db.prepare('INSERT INTO turn_items SELECT ?,item,data FROM turn_items WHERE turn=?').run(
          copy,
          row.id
        )
        db.prepare('INSERT INTO copied_turns VALUES(?)').run(copy)
        db.prepare(
          'INSERT INTO isolated_turns SELECT ? WHERE EXISTS(SELECT 1 FROM isolated_turns WHERE id=?)'
        ).run(copy, row.id)
      }
      if (before) db.prepare('INSERT INTO context_starts VALUES(?,?)').run(id, before)
      db.prepare('INSERT INTO thread_meta(thread,parent,origin) VALUES(?,?,?)').run(id, t.id, turn)
      db.exec('COMMIT')
      return id
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  async function search(p) {
    const request = ++generation
    const term = typeof p.query === 'string' ? p.query.trim().toLowerCase() : ''
    if (!term || term.length > 160) throw new Error('Enter up to 160 characters.')
    const clauses = [
        'v.rowid<?',
        "NOT EXISTS(SELECT 1 FROM learn_helpers h WHERE h.thread=v.thread AND h.kind='examiner')"
      ],
      args = []
    if (p.id) {
      clauses.push('v.thread=?')
      args.push(p.id)
    }
    if (p.archived !== true) clauses.push('t.archived=0')
    if (p.recovery === true) clauses.push("v.step IN ('Interrupted','Failed','Stopped')")
    const statement = db.prepare(
      'SELECT v.rowid AS seq,v.thread,v.id,v.prompt,v.text,v.task,v.started,v.step,t.title,t.folder,t.archived FROM turns v JOIN threads t ON t.id=v.thread WHERE ' +
        clauses.join(' AND ') +
        ' ORDER BY v.rowid DESC LIMIT 75'
    )
    let cursor = Number.isSafeInteger(p.before) && p.before > 0 ? p.before : Number.MAX_SAFE_INTEGER
    const hits = []
    while (request === generation) {
      let count = 0,
        total = 0
      for (const row of statement.iterate(cursor, ...args)) {
        cursor = row.seq
        count++
        for (const raw of [row.prompt, row.text]) {
          const index = raw.toLowerCase().indexOf(term)
          if (index < 0) continue
          const { prompt, text, ...item } = row
          hits.push({
            ...item,
            excerpt:
              (index > 55 ? '…' : '') +
              raw.slice(Math.max(0, index - 55), index + term.length + 105).replace(/\s+/g, ' ')
          })
          break
        }
        if (hits.length === 50) return { hits, before: cursor }
        total += row.prompt.length + row.text.length
        if (total > 500000) break
      }
      if (count < 75 && total <= 500000) return { hits, before: null }
      await yieldToUI()
    }
    return { hits: [], before: null }
  }
  return {
    page,
    search,
    fork,
    cancel() {
      generation++
    },
    pin(id, value) {
      db.prepare(
        'INSERT INTO thread_meta(thread,pinned) VALUES(?,?) ON CONFLICT(thread) DO UPDATE SET pinned=excluded.pinned'
      ).run(id, +!!value)
    }
  }
}
module.exports = { conversations }
