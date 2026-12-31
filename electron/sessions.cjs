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

/** The data folder owns a session, not the executable, so a CLI update keeps every conversation. */
function identity({ index, exe, folder, model, write, profileId }) {
  if (!validProvider(index) || !exe || !folder) throw new Error('Invalid session profile.')
  const home = process.env[definitions[index].home]
  return JSON.stringify([index, folder, model || '', !!write, profileId || '', home || ''])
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
      state TEXT NOT NULL, session_id TEXT, ticket TEXT NOT NULL,
      PRIMARY KEY(thread,scope), UNIQUE(provider,session_id)
    );
    UPDATE provider_sessions SET state='interrupted' WHERE state='running';
  `)
  // Scopes used to hold the executable as a seventh field.
  const rescope = db.prepare('UPDATE OR IGNORE provider_sessions SET scope=? WHERE rowid=?')
  for (const row of db.prepare('SELECT rowid AS id, scope FROM provider_sessions').all()) {
    const fields = JSON.parse(row.scope)
    if (fields.length === 7) rescope.run(JSON.stringify(fields.toSpliced(1, 1)), row.id)
  }
  const record = db.prepare('SELECT * FROM provider_sessions WHERE thread=? AND scope=?')
  const reserve = db.prepare(`INSERT INTO provider_sessions
    (thread,provider,scope,state,session_id,ticket) VALUES (?,?,?,'running',?,?)
    ON CONFLICT(thread,scope) DO UPDATE SET state='running',session_id=excluded.session_id,ticket=excluded.ticket`)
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
    const resume = fresh ? null : (previous?.session_id ?? null)
    if (previous && !fresh && !(recover && !resume) && !validId(index, resume))
      throw new Error('Invalid saved session. Start a fresh session to continue.')
    const ticket = randomUUID()
    reserve.run(thread, index, scope, resume, ticket)
    const session = Object.freeze({ thread, index, scope, ticket, resume })
    issued.set(session, {
      active() {
        const current = record.get(thread, scope)
        return current?.ticket === ticket && current.state === 'running'
      },
      claim(id) {
        if (fresh && id === previous?.session_id) return false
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
    status,
    has: (options) => status(options) === 'ready',
    forget: (thread) => db.prepare('DELETE FROM provider_sessions WHERE thread=?').run(thread),
    invalidate: (index) => db.prepare('DELETE FROM provider_sessions WHERE provider=?').run(index)
  }
}

module.exports = { createSessions, validId, verifySession }
