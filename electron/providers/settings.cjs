const { validProvider } = require('./registry.cjs')
function composer(db, live, config, profileFor) {
  const preference = () =>
    JSON.parse(db.prepare("SELECT value FROM settings WHERE key='composer'").get()?.value || '{}')
  function settings(t) {
    if (!t)
      return { provider: 0, model: config()[0].model || '', effort: '', access: 'ask', ...preference() }
    const { effort = '', access = 'ask' } = live.state(t.id)
    return { provider: t.provider, model: profileFor(t.id, t.provider).model, effort, access }
  }
  function configure(id, p) {
    const { provider, model, effort, access } = p
    if (
      !validProvider(provider) ||
      typeof model !== 'string' ||
      !/^([\w./:+][\w./:+-]{0,119})?$/.test(model) ||
      typeof effort !== 'string' ||
      !/^\w{0,32}$/.test(effort) ||
      !['plan', 'ask', 'edits', 'full'].includes(access)
    )
      throw Error('Invalid thread settings.')
    if (!id) return
    db.prepare(
      'INSERT INTO chat_state(thread,effort,access) VALUES(?,?,?) ON CONFLICT(thread) DO UPDATE SET effort=excluded.effort,access=excluded.access'
    ).run(id, effort, access)
    db.prepare('UPDATE threads SET provider=? WHERE id=?').run(provider, id)
    if (model) db.prepare('INSERT OR REPLACE INTO thread_models VALUES(?,?,?)').run(id, provider, model)
    else db.prepare('DELETE FROM thread_models WHERE thread=? AND provider=?').run(id, provider)
  }
  /** The access of a chat beside a server says nothing about how other threads should start. */
  function update(p, t, beside = false) {
    const next = settings(t)
    if (!Object.keys(next).some((key) => p[key] !== undefined)) return next
    if (p.provider !== undefined && p.provider !== next.provider) {
      if (!validProvider(p.provider)) throw Error('Invalid provider.')
      next.model = (t ? profileFor(t.id, p.provider) : config()[p.provider]).model || ''
      next.effort = ''
    }
    for (const key of Object.keys(next)) if (p[key] !== undefined) next[key] = p[key]
    configure(t?.id, next)
    db.prepare("INSERT OR REPLACE INTO settings VALUES('composer',?)").run(
      JSON.stringify(beside ? { ...next, access: preference().access ?? 'ask' } : next)
    )
    if (t) live.push({ event: 'thread', id: t.id })
    return next
  }
  return { preference, settings, configure, update }
}
module.exports = { composer }
