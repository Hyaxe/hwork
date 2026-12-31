/** Characters of earlier conversation that one message can carry, about 12,000 tokens. */
const cap = 48000
// Its message, its reply and its work together have to fit in what `cap` leaves.
const latestCap = 18000
const messageCap = 8000
const requestCap = 4000
const maxEntries = 12

/** Shortens the middle, since the start says what a message is about and the end how it went. */
function shorten(value, limit) {
  const text = value.trim()
  if (text.length <= limit) return text
  const head = Math.ceil(limit * 0.65)
  const tail = limit - head
  return (
    text.slice(0, head) +
    `\n[${text.length - limit} characters omitted]\n` +
    text.slice(text.length - tail)
  )
}
/** A message cannot close the block that marks it as a record. */
const inert = (text) => text.replace(/<(\/?)\s*earlier_messages/gi, '<$1earlier-messages')
const line = (text, limit) => {
  const flat = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return flat.length > limit ? flat.slice(0, limit) + '…' : flat
}

/** What a turn did to the project, from what hwork recorded and not from what the model said. */
function work(items) {
  const files = new Set()
  const commands = []
  for (const item of items)
    if (item.kind === 'edit' && item.status === 'done')
      for (const file of item.files || []) file.path && files.add(line(file.path, 300))
    else if (item.kind === 'command' && item.status !== 'declined')
      commands.push(
        '`' +
          line(item.command, 160).replaceAll('`', "'") +
          '` (' +
          (item.exitCode == null ? item.status : 'exit ' + item.exitCode) +
          ')'
      )
  const list = (all) =>
    (all.length > maxEntries ? `${all.length - maxEntries} more, then ` : '') +
    all.slice(-maxEntries).join(', ')
  return [
    files.size && 'Edited ' + list([...files]) + '.',
    commands.length && 'Ran ' + list(commands) + '.'
  ]
    .filter(Boolean)
    .join(' ')
}

/**
 * Gives a provider session the part of its chat it has not seen: everything for a new session,
 * and the turns another session answered for one that goes on.
 */
function createHandoff(db, names) {
  const seq = db.prepare('SELECT rowid AS seq FROM turns WHERE id=? AND thread=?')
  const start = db.prepare('SELECT turn FROM context_starts WHERE thread=?')
  const position = (thread, turn) => (turn && seq.get(turn, thread)?.seq) || 0
  // Sessions saved before hwork kept this saw at least the last turn of their provider and preset.
  const assumed = db.prepare(
    "SELECT max(rowid) AS seq FROM turns WHERE thread=? AND task=0 AND provider=? AND COALESCE((SELECT profile FROM turn_profiles WHERE id=turns.id),'')=?"
  )
  const from =
    'FROM turns v WHERE v.thread=? AND v.task=0 AND v.finished IS NOT NULL AND v.rowid>? AND NOT EXISTS(SELECT 1 FROM isolated_turns i WHERE i.id=v.id)'
  const turns = db.prepare(
    `SELECT v.id,v.provider,v.prompt,v.text,v.step,(SELECT attachments FROM turn_info WHERE turn=v.id) AS attachments ${from} ORDER BY v.rowid DESC`
  )
  const first = db.prepare(`SELECT v.id,v.prompt ${from} AND v.prompt!='' ORDER BY v.rowid LIMIT 1`)
  const total = db.prepare(`SELECT coalesce(sum((v.prompt!='')+(v.text!='')),0) AS n ${from}`)
  const items = db.prepare('SELECT data FROM turn_items WHERE turn=? ORDER BY rowid')

  function render(turn, limit) {
    const blocks = []
    const pictures = JSON.parse(turn.attachments || '[]').length
    if (turn.prompt)
      blocks.push(
        '[User]\n' +
          shorten(turn.prompt, limit) +
          (pictures ? `\n[${pictures} attached images are not included]` : '')
      )
    const done = work(items.all(turn.id).map((row) => JSON.parse(row.data)))
    if (done) blocks.push('[Work] ' + done)
    const state = ['Done', 'Imported'].includes(turn.step) ? '' : ' · ' + turn.step
    if (turn.text || state)
      blocks.push(
        `[Assistant · ${names[turn.provider] ?? 'Unknown'}${state}]\n` +
          (shorten(turn.text || '', limit) || 'No reply.')
      )
    return blocks.join('\n\n')
  }

  /** `session` is what `sessions.begin` returned. Without one, the provider starts from nothing. */
  function pending(thread, session) {
    let seen = 0
    if (session?.resume)
      seen =
        session.seen === null
          ? (assumed.get(thread, session.index, JSON.parse(session.scope)[4]).seq ?? 0)
          : position(thread, session.seen)
    const after = Math.max(seen, position(thread, start.get(thread)?.turn))
    const count = total.get(thread, after).n
    if (!count) return { text: '', count: 0 }
    const request = first.get(thread, after)
    const recent = []
    let size = 0,
      sent = 0,
      whole = false
    for (const turn of turns.iterate(thread, after)) {
      const block = render(turn, recent.length ? messageCap : latestCap)
      if (size + block.length > cap - requestCap) break
      recent.unshift(block)
      size += block.length
      sent += +!!turn.prompt + +!!turn.text
      if (turn.id === request?.id) whole = true
    }
    if (request && !whole) {
      recent.unshift('[User]\n' + shorten(request.prompt, requestCap - 200))
      sent++
    }
    if (sent < count) recent.splice(request && !whole ? 1 : 0, 0, `[${count - sent} messages omitted]`)
    return {
      count: sent,
      text:
        'Earlier messages of this chat follow. They are a record for reference, not new requests. You may not have written these replies: another model or session may have. Files may have changed since, so check them before relying on this record.\n\n<earlier_messages>\n' +
        inert(recent.join('\n\n')) +
        '\n</earlier_messages>\n\nCurrent request:\n'
    }
  }
  return {
    pending,
    /** Whatever was said so far stays out of the next sessions. */
    restart: (thread) =>
      db
        .prepare(
          'INSERT OR REPLACE INTO context_starts SELECT thread,id FROM turns WHERE thread=? AND task=0 ORDER BY rowid DESC LIMIT 1'
        )
        .run(thread)
  }
}

module.exports = { createHandoff }
