const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { names, definitions } = require('./providers/registry.cjs')

const levels = ['plan', 'ask', 'edits', 'full']
const maxRunning = 8
const reportLimit = 16000
const preface =
  'You are a subagent working for another agent. Do the task yourself in the current folder. Your final message is the only thing it receives, so end with a short report: what you did, what you found, files you changed and anything left open.\n\nTask:\n'
const clip = (value, limit) =>
  value.length > limit
    ? value.slice(0, limit) + '\n[truncated, read the subagent chat for the rest]'
    : value
const slug = (value) =>
  value
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 32) || 'task'

/**
 * Lets the model of one chat put other models to work. Each subagent is a chat of its own with a
 * row here naming its owner. Reports go back once, either through task_status or as one message.
 */
function createOrchestrator(db, workspace) {
  const { runs, live, thread, settings, configure, create, send, stop, catalog, host } = workspace
  db.exec(`CREATE TABLE IF NOT EXISTS subagents(thread TEXT PRIMARY KEY,owner TEXT NOT NULL,created INTEGER,delivered INTEGER DEFAULT 0,folder TEXT,branch TEXT);
 CREATE INDEX IF NOT EXISTS owned ON subagents(owner);
 CREATE TABLE IF NOT EXISTS report_turns(turn TEXT PRIMARY KEY,tasks TEXT);`)
  const ownerOf = db.prepare('SELECT * FROM subagents WHERE thread=?')
  const owned = db.prepare('SELECT * FROM subagents WHERE owner=? ORDER BY created,rowid')
  const mark = db.prepare('UPDATE subagents SET delivered=? WHERE thread=?')
  const lastTurn = db.prepare(
    'SELECT id,provider,text,step,error,started,finished FROM turns WHERE thread=? AND task=0 ORDER BY rowid DESC LIMIT 1'
  )
  const waiters = new Set()
  let closed = false

  const active = (id) => [...runs.entries()].find(([, r]) => r.thread === id && !r.task)
  const busy = (id) => !!active(id) || live.queue(id).length > 0
  const accessOf = (id) => settings(thread(id)).access
  const capped = (wanted, limit) =>
    levels[Math.min(levels.indexOf(wanted ?? limit), levels.indexOf(limit))]

  /** Subagents do the work themselves, and background tasks only read. */
  const available = (id, turn) =>
    !ownerOf.get(id) && !workspace.isHelper(id) && !!runs.get(turn) && !runs.get(turn).task

  function report(row, full = true) {
    const t = thread(row.thread)
    const turn = lastTurn.get(row.thread)
    const working = busy(row.thread)
    const status = live.waiting(row.thread).length
      ? 'waiting for the user in its chat'
      : working
        ? 'running'
        : { Done: 'done', Failed: 'failed', Stopped: 'stopped' }[turn?.step] || 'interrupted'
    const { model } = settings(t)
    return {
      task: row.thread,
      title: t.title,
      agent: [names[t.provider], model].filter(Boolean).join(' · '),
      status,
      ...(row.branch ? { branch: row.branch, folder: row.folder } : {}),
      ...(!working && full ? { report: clip(turn?.text || '', reportLimit) } : {}),
      ...(!working && turn?.error ? { error: turn.error } : {})
    }
  }

  async function choose(p, own) {
    const rows = (await catalog()).filter((row) => row.installed && !row.error)
    const wanted = p.provider?.trim().toLowerCase()
    let row
    if (wanted) {
      row = rows.find((r) =>
        [names[r.index], definitions[r.index].binary].some((x) => x?.toLowerCase() === wanted)
      )
      if (!row)
        throw Error(
          'Provider ' +
            p.provider +
            ' is not available. Installed: ' +
            rows.map((r) => r.name.toLowerCase()).join(', ') +
            '.'
        )
    } else if (p.model) {
      const has = (r) => r.models.some((m) => m.id === p.model)
      row = rows.find((r) => r.index === own.provider && has(r)) || rows.find(has)
      if (!row)
        throw Error(
          'No installed provider lists ' + p.model + '. Call list_agents, or name its provider.'
        )
    } else row = rows.find((r) => r.index === own.provider)
    if (!row) throw Error('This provider is not available. Call list_agents.')
    const same = row.index === own.provider
    const model = p.model ?? (same ? own.model : row.default || '')
    const efforts = row.models.find((m) => m.id === model)?.efforts
    if (p.effort && efforts && !efforts.includes(p.effort))
      throw Error('That model supports these efforts: ' + (efforts.join(', ') || 'none') + '.')
    return { provider: row.index, model, effort: p.effort ?? (same && !p.model ? own.effort : '') }
  }

  async function worktree(run, folder, title, signal) {
    if (!folder || !host.worktree) throw Error('Worktree isolation needs a Git project.')
    const branch = 'hwork/' + slug(title) + '-' + randomUUID().slice(0, 6)
    if (accessOf(run.thread) !== 'full') {
      const answer = await live.ask({
        signal,
        thread: run.thread,
        turn: run.turn,
        title: 'Create a worktree for this subagent?',
        detail:
          title + '\nBranch ' + branch + ' from the last commit, in a new folder next to the project.',
        options: [
          { id: 'once', label: 'Create', tone: 'primary' },
          { id: 'deny', label: 'Deny', tone: 'danger' }
        ]
      })
      if (answer !== 'once') throw Error('The user declined the worktree.')
    }
    return { branch, folder: await host.worktree(folder, branch) }
  }

  const titleOf = (p, body) => (p.title?.trim() || body.trim().split('\n')[0]).slice(0, 70)
  const running = (id) => owned.all(id).filter((row) => busy(row.thread)).length

  async function delegate(run, p, signal) {
    const t = thread(run.thread)
    const own = settings(t)
    const check = () => {
      if (signal.aborted || closed || !runs.has(run.turn)) throw Error('This turn ended.')
      if (running(t.id) >= maxRunning)
        throw Error('At most ' + maxRunning + ' subagents run at once. Wait for one to end.')
    }
    check()
    const choice = await choose(p, own)
    const title = titleOf(p, p.task)
    const tree = p.isolation === 'worktree' ? await worktree(run, t.folder, title, signal) : null
    check()
    const id = create(t.folder, choice.provider, title)
    db.prepare('INSERT INTO subagents VALUES(?,?,?,0,?,?)').run(
      id,
      t.id,
      Date.now(),
      tree?.folder ?? null,
      tree?.branch ?? null
    )
    if (tree) {
      db.prepare('UPDATE threads SET folder=? WHERE id=?').run(tree.folder, id)
      db.prepare('INSERT OR IGNORE INTO linked SELECT ?,key FROM linked WHERE folder=?').run(
        tree.folder,
        t.folder
      )
    }
    configure(id, { ...choice, access: capped(p.access, own.access) })
    runs.get(run.turn).stream.emit({
      event: 'item',
      item: {
        id: 'subagent-' + id,
        kind: 'subagent',
        title,
        thread: id,
        provider: choice.provider,
        model: choice.model,
        status: 'done'
      }
    })
    send(thread(id), { prompt: p.task, provider: choice.provider, preface })
    live.push({ event: 'threads' })
    return {
      ...report(ownerOf.get(id), false),
      next: 'Its report arrives as a message after your turn, or call task_status with wait.'
    }
  }

  function mine(run, id) {
    const row = ownerOf.get(id)
    if (row?.owner !== run.thread)
      throw Error('Unknown task. Call task_status without arguments to list yours.')
    return row
  }
  /** A report that was read here is not sent again as a message. */
  function collect(rows) {
    return rows.map((row) => {
      const value = report(row)
      if ('report' in value) mark.run(1, row.thread)
      return value
    })
  }
  async function status(run, p, signal) {
    const rows = () => (p.task ? [mine(run, p.task)] : owned.all(run.thread))
    const wait = Math.min(45, Math.max(0, p.wait || 0)) * 1000
    const pending = rows()
      .filter((row) => busy(row.thread))
      .map((row) => row.thread)
    const unread = rows().some((row) => !row.delivered && !pending.includes(row.thread))
    if (wait && pending.length && !unread)
      await new Promise((resolve) => {
        const entry = (id) => {
          if (id && !pending.includes(id)) return
          waiters.delete(entry)
          clearTimeout(timer)
          resolve()
        }
        const timer = setTimeout(entry, wait)
        waiters.add(entry)
        signal.addEventListener('abort', () => entry(), { once: true })
      })
    if (signal.aborted || closed) throw Error('Cancelled.')
    return collect(
      p.task ? rows() : rows().filter((row) => !row.delivered || pending.includes(row.thread))
    )
  }

  function message(id, prompt) {
    const t = thread(id)
    if (active(id)) return workspace.enqueue(t, prompt)
    return send(t, { prompt, provider: t.provider, queued: true })
  }

  async function call(run, name, p, signal) {
    if (!available(run.thread, run.turn))
      throw Error('Subagents cannot delegate. Do the work yourself.')
    if (name === 'list_agents') {
      const own = settings(thread(run.thread))
      return {
        you: {
          provider: names[own.provider].toLowerCase(),
          model: own.model || 'default',
          access: own.access
        },
        agents: (await catalog())
          .filter((row) => row.installed && !row.error)
          .map((row) => ({
            provider: row.name.toLowerCase(),
            default: row.default || undefined,
            models: row.models
              .slice(0, 60)
              .map((m) => ({ id: m.id, efforts: m.efforts.length ? m.efforts : undefined }))
          }))
      }
    }
    if (name === 'delegate_task') return delegate(run, p, signal)
    if (name === 'task_status') return status(run, p, signal)
    if (name === 'task_send') {
      const row = mine(run, p.task)
      if (levels.indexOf(accessOf(row.thread)) > levels.indexOf(accessOf(run.thread)))
        throw Error('That subagent has broader access than this chat.')
      message(row.thread, p.message)
      mark.run(0, row.thread)
      live.push({ event: 'thread', id: row.thread })
      return report(row, false)
    }
    if (name === 'task_cancel') {
      const row = mine(run, p.task)
      cancel(row)
      return report(row)
    }
    if (name === 'list_chats') {
      const words = (p.query || '').toLowerCase().split(/\s+/).filter(Boolean)
      return workspace
        .list()
        .filter((t) => !t.owner && !t.archived && t.stage !== 'blank' && t.id !== run.thread)
        .filter((t) =>
          words.every((word) => (t.title + ' ' + path.basename(t.folder)).toLowerCase().includes(word))
        )
        .slice(0, 40)
        .map((t) => ({
          chat: t.id,
          title: t.title,
          project: t.folder && path.basename(t.folder),
          provider: names[t.provider],
          status: t.status,
          updated: new Date(t.updated).toISOString()
        }))
    }
    if (name === 'read_chat') {
      const t = thread(p.chat)
      return {
        title: t.title,
        messages: db
          .prepare('SELECT prompt,text,step FROM turns WHERE thread=? ORDER BY rowid DESC LIMIT 6')
          .all(t.id)
          .reverse()
          .map((turn) => ({
            user: clip(turn.prompt, 2000),
            assistant: clip(turn.text, 4000),
            step: turn.step
          }))
      }
    }
    if (name === 'send_to_chat') {
      const t = thread(p.chat)
      if (t.id === run.thread) throw Error('That is this chat.')
      if (workspace.isHelper(t.id)) throw Error('That chat belongs to the user.')
      if (ownerOf.get(t.id))
        throw Error('That chat is a subagent. Its owner talks to it with task_send.')
      if (levels.indexOf(accessOf(t.id)) > levels.indexOf(accessOf(run.thread)))
        throw Error('That chat has broader access than this one. Ask the user to send the message.')
      message(t.id, p.message)
      live.push({ event: 'thread', id: t.id })
      return { chat: t.id, title: t.title, sent: true }
    }
    if (name === 'create_chat') {
      const t = thread(run.thread)
      const own = settings(t)
      const choice = await choose(p, own)
      if (signal.aborted || closed) throw Error('This turn ended.')
      const title = titleOf(p, p.message)
      const id = create(t.folder, choice.provider, title)
      configure(id, { ...choice, access: own.access })
      send(thread(id), { prompt: p.message, provider: choice.provider })
      live.push({ event: 'threads' })
      return { chat: id, title }
    }
    throw Error('Unknown tool.')
  }

  /** Hands every finished report to the owner in one message, when it can take a turn. */
  function deliver(owner) {
    if (closed || busy(owner)) return
    const rows = owned.all(owner)
    if (rows.some((row) => busy(row.thread))) return
    const ready = rows.filter((row) => !row.delivered && lastTurn.get(row.thread)?.finished)
    const t = thread(owner)
    if (!ready.length || t.archived) return
    const reports = ready.map((row) => report(row))
    const prompt = reports
      .map((r) =>
        [
          '## ' + r.title,
          r.agent +
            ' · ' +
            r.status +
            ' · task ' +
            r.task +
            (r.branch ? '\nBranch ' + r.branch + ' in ' + r.folder : ''),
          r.report || r.error || 'It left no report.'
        ].join('\n\n')
      )
      .join('\n\n')
    for (const row of ready) mark.run(1, row.thread)
    try {
      const turn = send(t, {
        prompt: prompt.slice(0, 99000),
        provider: t.provider,
        queued: true,
        preface:
          'Your subagents ended. Their reports follow. Check what matters before you rely on it, then continue the work the user asked for.\n\n'
      })
      db.prepare('INSERT INTO report_turns VALUES(?,?)').run(
        turn,
        JSON.stringify(reports.map(({ task, title, status }) => ({ thread: task, title, status })))
      )
      live.push({ event: 'thread', id: owner })
    } catch {
      for (const row of ready) mark.run(0, row.thread)
    }
  }
  function finished(id) {
    const row = ownerOf.get(id)
    // A failed or stopped turn leaves its queue, and nobody would resume it here.
    if (row && !active(id)) db.prepare('DELETE FROM chat_queue WHERE thread=?').run(id)
    if (!busy(id)) for (const wake of [...waiters]) wake(id)
    // The owner may be reading this report through task_status right now.
    setTimeout(() => deliver(row ? row.owner : id), 50).unref()
  }
  function cancel(row) {
    mark.run(1, row.thread)
    db.prepare('DELETE FROM chat_queue WHERE thread=?').run(row.thread)
    const [turn] = active(row.thread) || []
    if (turn) stop(turn)
  }
  return {
    available,
    call,
    finished,
    reports: (turn) =>
      JSON.parse(db.prepare('SELECT tasks FROM report_turns WHERE turn=?').get(turn)?.tasks || 'null'),
    owner: (id) => ownerOf.get(id)?.owner,
    /** A subagent that goes on after a restart owes its report again. */
    resumed(id) {
      if (!ownerOf.get(id)) return ''
      mark.run(0, id)
      return preface
    },
    children: (id) => owned.all(id).map((row) => row.thread),
    folders: () =>
      db
        .prepare('SELECT folder FROM subagents WHERE folder IS NOT NULL')
        .all()
        .map((x) => x.folder),
    /** Stopping a chat stops the work it asked for. */
    stopAll(id) {
      for (const row of owned.all(id)) if (busy(row.thread)) cancel(row)
    },
    close() {
      closed = true
      for (const wake of [...waiters]) wake()
    }
  }
}
module.exports = { createOrchestrator }
