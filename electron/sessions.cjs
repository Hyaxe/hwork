const { validProvider, definitions } = require('./providers/registry.cjs')
const { randomUUID } = require('node:crypto')

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
const openCodeId = /^ses_[a-zA-Z0-9_-]{8,100}$/
const issued = new WeakMap()

function validId(index, value) {
  if (!validProvider(index) || typeof value !== 'string' || !definitions[index].driver) return false
  if (definitions[index].driver === 'pi')
    return (
      value.length < 2048 &&
      !/^[\\/]{2}|[\x00-\x1f]/.test(value) &&
      require('node:path').isAbsolute(value) &&
      value.endsWith('.jsonl')
    )
  return (index === 2 ? openCodeId : index < 2 ? uuid : /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,255}$/).test(
    value
  )
}

/**
 * The data folder owns a session, not the executable, so a CLI update keeps every conversation.
 * A portable provider goes on with the same session under another model and access. The others keep
 * one session per pair, because nobody has confirmed that they apply both to a session that goes on.
 */
function identity({ index, exe, folder, model, write, profileId }) {
  if (!validProvider(index) || !exe || !folder) throw new Error('Invalid session profile.')
  const home = process.env[definitions[index].home]
  const pair = definitions[index].portable ? [null, null] : [model || '', !!write]
  return JSON.stringify([index, folder, ...pair, profileId || '', home || ''])
}

function verifySession(session, options) {
  const binding = issued.get(session)
  if (
    !binding ||
    !binding.active() ||
    session.scope !== identity(options) ||
    options.task ||
    (options.thread && options.thread !== session.thread)
  )
    throw new Error('Invalid provider session scope.')
  issued.delete(session)
  return binding.claim
}

function createSessions(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS provider_sessions (
      thread TEXT NOT NULL, provider INTEGER NOT NULL, scope TEXT NOT NULL,
      state TEXT NOT NULL, session_id TEXT, ticket TEXT NOT NULL, seen TEXT, model TEXT,
      PRIMARY KEY(thread,scope), UNIQUE(provider,session_id)
    );
    UPDATE provider_sessions SET state='interrupted' WHERE state='running';
  `)
  const columns = db.prepare('PRAGMA table_info(provider_sessions)').all()
  for (const name of ['seen', 'model'])
    if (!columns.some((x) => x.name === name))
      db.exec(`ALTER TABLE provider_sessions ADD COLUMN ${name} TEXT`)
  // Scopes used to hold the executable as a seventh field.
  const rescope = db.prepare('UPDATE OR IGNORE provider_sessions SET scope=? WHERE rowid=?')
  for (const row of db.prepare('SELECT rowid AS id, scope FROM provider_sessions').all()) {
    const fields = JSON.parse(row.scope)
    if (fields.length === 7) rescope.run(JSON.stringify(fields.toSpliced(1, 1)), row.id)
  }
  join()
  /**
   * Portable providers used to have a session per model and access. The one with the latest turn
   * stays. When nothing says which that is, none does, and the next message takes the chat along.
   */
  function join() {
    const groups = new Map()
    for (const row of db.prepare('SELECT rowid AS id,thread,scope,seen FROM provider_sessions').all()) {
      const fields = JSON.parse(row.scope)
      if (!definitions[fields[0]]?.portable || fields[2] === null) continue
      const scope = JSON.stringify(fields.with(2, null).with(3, null))
      const key = JSON.stringify([row.thread, scope])
      groups.set(key, [...(groups.get(key) ?? []), { ...row, scope, model: fields[2] }])
    }
    for (const rows of groups.values()) {
      const at = (row) =>
        db.prepare('SELECT rowid AS seq FROM turns WHERE id=?').get(row.seen)?.seq ?? 0
      if (rows.length > 1 && rows.some((row) => row.seen === null)) continue
      const row = rows.length > 1 ? rows.reduce((a, b) => (at(b) > at(a) ? b : a)) : rows[0]
      db.prepare('UPDATE OR IGNORE provider_sessions SET scope=?,model=? WHERE rowid=?').run(
        row.scope,
        row.model,
        row.id
      )
    }
  }
  const record = db.prepare('SELECT * FROM provider_sessions WHERE thread=? AND scope=?')
  const reserve = db.prepare(`INSERT INTO provider_sessions
    (thread,provider,scope,state,session_id,ticket,seen,model) VALUES (?,?,?,'running',?,?,'',?)
    ON CONFLICT(thread,scope) DO UPDATE SET state='running',session_id=excluded.session_id,ticket=excluded.ticket,model=excluded.model,
    seen=CASE WHEN excluded.session_id IS NULL THEN '' ELSE seen END`)
  const see = db.prepare('UPDATE provider_sessions SET seen=? WHERE thread=? AND scope=? AND ticket=?')
  const complete = db.prepare(`UPDATE provider_sessions SET state=?,session_id=?
    WHERE thread=? AND scope=? AND ticket=? AND state='running'`)

  function status(options) {
    return record.get(options.thread, identity(options))?.state || 'new'
  }

  function begin(options, { fresh = false, recover = false } = {}) {
    const { index, thread } = options
    if (!thread || options.task) throw new Error('Native sessions require a foreground thread.')
    const scope = identity(options)
    const previous = record.get(thread, scope)
    if (previous?.state === 'running') throw new Error('Provider session is busy.')
    if (previous?.state === 'interrupted' && !fresh && !recover)
      throw new Error('This session was interrupted. Start a fresh session to continue.')
    // A session keeps the model it was given, so going back to the default of the CLI needs a new one.
    const pinned = !!definitions[index].portable && !!previous?.model && !options.model
    const resume = fresh || pinned ? null : (previous?.session_id ?? null)
    if (previous && !fresh && !pinned && !(recover && !resume) && !validId(index, resume))
      throw new Error('Invalid saved session. Start a fresh session to continue.')
    const ticket = randomUUID()
    reserve.run(thread, index, scope, resume, ticket, options.model || '')
    // The last turn it saw. Null when the session is older than this record.
    const seen = resume ? previous.seen : ''
    const session = Object.freeze({ thread, index, scope, ticket, resume, seen })
    issued.set(session, {
      active() {
        const current = record.get(thread, scope)
        return current?.ticket === ticket && current.state === 'running'
      },
      claim(id) {
        if ((fresh || pinned) && id === previous?.session_id) return false
        return complete.run('running', id, thread, scope, ticket).changes === 1
      }
    })
    return session
  }

  function finish(session, result) {
    issued.delete(session)
    const { thread, index, scope, ticket, resume } = session
    const row = record.get(thread, scope)
    if (row?.ticket !== ticket || row.state !== 'running') return
    if (result.step === 'Done' && !result.error) {
      const id = result.sessionId
      if (
        validId(index, id) &&
        (!resume || resume === id) &&
        (!row.session_id || row.session_id === id)
      ) {
        try {
          complete.run('ready', id, thread, scope, ticket)
          return
        } catch (error) {
          if (error.errcode !== 2067) throw error
        }
      }
      result.step = 'Failed'
      result.text = ''
      result.error = 'Provider session could not be verified. Start a fresh session.'
    }
    complete.run('interrupted', row.session_id, thread, scope, ticket)
  }
  return {
    begin,
    finish,
    /** The provider has this turn, and with it every turn before it. */
    saw: ({ thread, scope, ticket }, turn) => see.run(turn, thread, scope, ticket),
    status,
    has: (options) => status(options) === 'ready',
    forget: (thread) => db.prepare('DELETE FROM provider_sessions WHERE thread=?').run(thread),
    invalidate: (index) => db.prepare('DELETE FROM provider_sessions WHERE provider=?').run(index)
  }
}

module.exports = { createSessions, validId, verifySession }
