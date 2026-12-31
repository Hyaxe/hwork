const { randomUUID } = require('node:crypto')
function timeline(db, host, runs) {
  db.exec(`CREATE TABLE IF NOT EXISTS turn_items(turn TEXT,item TEXT,data TEXT,PRIMARY KEY(turn,item));
 CREATE TABLE IF NOT EXISTS turn_info(turn TEXT PRIMARY KEY,model TEXT,effort TEXT,attachments TEXT,context TEXT);
 CREATE TABLE IF NOT EXISTS chat_state(thread TEXT PRIMARY KEY,effort TEXT DEFAULT '',access TEXT DEFAULT 'ask',settled INTEGER DEFAULT 0,unread INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS chat_queue(id TEXT PRIMARY KEY,thread TEXT,data TEXT);
 CREATE TABLE IF NOT EXISTS resumed_turns(id TEXT PRIMARY KEY);
 CREATE INDEX IF NOT EXISTS queued_thread ON chat_queue(thread);
 UPDATE turn_items SET data=json_set(data,'$.status','failed','$.finished',(SELECT finished FROM turns WHERE id=turn)) WHERE json_extract(data,'$.status')='running' AND turn IN (SELECT id FROM turns WHERE step='Interrupted');`)
  const requests = new Map()
  /** Learn mode changes what a question shows and adds to its answer. */
  const policy = {
    present: (request) => request,
    answer: (_, p) => ({ p }),
    closed() {},
    silent: new Set()
  }
  /** The chat of an examiner holds the answers of a quiz, so no window hears about it. */
  const push = (e) => policy.silent.has(e.thread) || host.push?.(e)
  const ensure = (id) => db.prepare('INSERT OR IGNORE INTO chat_state(thread) VALUES(?)').run(id)
  const state = (id) => db.prepare('SELECT * FROM chat_state WHERE thread=?').get(id) || {}
  const items = db.prepare('SELECT data FROM turn_items WHERE turn=? ORDER BY rowid')
  const write = db.prepare(
    'INSERT INTO turn_items VALUES(?,?,?) ON CONFLICT(turn,item) DO UPDATE SET data=excluded.data'
  )
  const meta = db.prepare('SELECT rowid AS seq,* FROM turns WHERE id=?')
  const last = db.prepare(
    "SELECT step,substr(coalesce(nullif(text,''),prompt),1,150) AS preview FROM turns WHERE thread=? ORDER BY rowid DESC LIMIT 1"
  )
  const waiting = (id) =>
    [...requests.values()].filter((x) => x.request.thread === id).map((x) => x.request)
  function summary(id) {
    const s = state(id),
      row = last.get(id)
    const active = [...runs.values()].filter((r) => r.thread === id).length
    return {
      active,
      status: waiting(id).length
        ? 'waiting'
        : active
          ? 'working'
          : row?.step === 'Failed'
            ? 'failed'
            : 'idle',
      preview: row?.preview || '',
      settled: !!s.settled,
      unread: !!s.unread
    }
  }
  function closeRequest(id, value) {
    const entry = requests.get(id)
    if (!entry) return
    requests.delete(id)
    policy.closed(id)
    push({ event: 'request-closed', thread: entry.request.thread, id })
    push({ event: 'threads' })
    entry.resolve?.(value)
  }
  function request(data, resolve) {
    const { thread, turn } = data
    if (!runs.has(turn) || runs.get(turn).thread !== thread) {
      resolve?.('deny')
      return
    }
    const request = policy.present({ kind: 'approval', ...data, id: randomUUID() })
    if (!request) {
      if (resolve) resolve('deny')
      else runs.get(turn).process.respond(data.id, { option: 'deny' })
      return
    }
    requests.set(request.id, { request, resolve, native: data.id })
    push({ event: 'request', request })
    push({ event: 'threads' })
    return request.id
  }
  function respond(p) {
    const entry = requests.get(p.request)
    if (!entry || entry.request.thread !== p.id) throw Error('Request expired.')
    const { request, native } = entry
    if (request.kind === 'approval' && !request.options.some((x) => x.id === p.option))
      throw Error('Invalid approval option.')
    const answer = policy.answer(request, p)
    if (!entry.resolve) runs.get(request.turn).process.respond(native, answer.p)
    // Before the request closes, while what it hid is still known.
    answer.done?.()
    closeRequest(p.request, p.option)
  }
  const lookup = db.prepare('SELECT model,effort,attachments FROM turn_info WHERE turn=?')
  const usage = db.prepare('SELECT model,input,output,cacheRead FROM usage_details WHERE turn=?')
  const resumed = db.prepare('SELECT 1 FROM resumed_turns WHERE id=?')
  function details(turn) {
    const row = lookup.get(turn),
      u = usage.get(turn)
    return {
      model: u?.model || row?.model || '',
      effort: row?.effort || '',
      ...(resumed.get(turn) && { resumed: true }),
      attachments: JSON.parse(row?.attachments || '[]'),
      usage: { input: u?.input || 0, output: u?.output || 0, cacheRead: u?.cacheRead || 0 }
    }
  }
  function context(id) {
    const row = db
      .prepare(
        'SELECT context FROM turn_info WHERE turn=(SELECT id FROM turns WHERE thread=? AND task=0 ORDER BY rowid DESC LIMIT 1)'
      )
      .get(id)
    return JSON.parse(row?.context || 'null')
  }
  function begin(turn, r, model, effort, attachments = []) {
    db.prepare('INSERT INTO turn_info VALUES(?,?,?,?,NULL)').run(
      turn,
      model || '',
      effort || '',
      JSON.stringify(attachments)
    )
    const thread = r.thread
    ensure(thread)
    db.prepare('UPDATE chat_state SET settled=0,unread=0 WHERE thread=?').run(thread)
    const report = () => push({ event: 'turn', thread, turn: { ...meta.get(turn), ...details(turn) } })
    report()
    push({ event: 'threads' })
    const map = (r.items = new Map()),
      dirty = new Set()
    function flush() {
      clearTimeout(r.flushTimer)
      r.flushTimer = null
      for (const id of dirty) write.run(turn, id, JSON.stringify(map.get(id)))
      dirty.clear()
      db.prepare('UPDATE turns SET text=?,step=?,tokens=? WHERE id=?').run(
        r.state.text,
        r.state.step,
        r.state.tokens,
        turn
      )
    }
    function emit(e) {
      if (!runs.has(turn)) return
      if (
        e.context &&
        Number.isSafeInteger(e.context.used) &&
        e.context.used >= 0 &&
        Number.isSafeInteger(e.context.size) &&
        e.context.size > 0
      )
        db.prepare('UPDATE turn_info SET context=? WHERE turn=?').run(JSON.stringify(e.context), turn)
      if (e.event === 'request') return request({ ...e.request, thread, turn })
      if (e.event === 'request-closed') {
        for (const [id, x] of requests)
          if (x.request.turn === turn && x.native === e.id) closeRequest(id, 'deny')
        return
      }
      if (!['item', 'delta'].includes(e.event)) return
      const id = e.event === 'item' ? e.item.id : e.item
      if (typeof id !== 'string' || !id) return
      const old = map.get(id)
      if (e.event === 'item') {
        const status = e.item.status || 'running'
        const item = {
          ...old,
          ...e.item,
          status,
          started: old?.started ?? Date.now(),
          finished: status === 'running' ? null : Date.now()
        }
        map.set(id, item)
        push({ event: 'item', thread, turn, item: { ...item } })
      } else {
        if (!old || typeof e.text !== 'string') return
        const field = ['command', 'tool'].includes(old.kind) ? 'output' : 'text'
        const text = e.text.slice(0, Math.max(0, 500000 - (old[field]?.length || 0)))
        if (!text) return
        old[field] = (old[field] || '') + text
        push({ event: 'delta', thread, turn, item: id, text })
      }
      dirty.add(id)
      if (map.get(id).kind === 'text') {
        if (e.event === 'delta' && r.lastText === id)
          r.state.text = (r.state.text + e.text).slice(0, 500000)
        else
          r.state.text = [...map.values()]
            .filter((x) => x.kind === 'text')
            .map((x) => x.text)
            .join('\n\n')
            .slice(0, 500000)
        if (e.event === 'item' && !old) r.lastText = id
      }
      if (!r.flushTimer) r.flushTimer = setTimeout(flush, 500)
    }
    function end(step) {
      for (const [id, x] of requests) if (x.request.turn === turn) closeRequest(id, 'deny')
      for (const item of map.values())
        if (item.status === 'running')
          emit({
            event: 'item',
            item: {
              ...item,
              status: step === 'Done' ? 'done' : step === 'Stopped' ? 'declined' : 'failed'
            }
          })
      flush()
      db.prepare('UPDATE chat_state SET unread=1 WHERE thread=?').run(thread)
      db.prepare('UPDATE threads SET updated=? WHERE id=?').run(Date.now(), thread)
    }
    return { emit, end, report }
  }
  return {
    policy,
    details,
    context,
    push,
    begin,
    respond,
    summary,
    state,
    ensure,
    waiting,
    ask: ({ signal, ...data }) =>
      new Promise((resolve) => {
        if (signal?.aborted) return resolve('deny')
        const id = request(data, resolve)
        if (id) signal?.addEventListener('abort', () => closeRequest(id, 'deny'), { once: true })
      }),
    items: (id) =>
      runs.get(id)?.items
        ? [...runs.get(id).items.values()]
        : items.all(id).map((x) => JSON.parse(x.data)),
    queue: (id) =>
      db
        .prepare('SELECT id,data FROM chat_queue WHERE thread=? ORDER BY rowid')
        .all(id)
        .map((x) => ({ id: x.id, ...JSON.parse(x.data) }))
  }
}
module.exports = { timeline }
