const { validProvider, definitions, launchModes } = require('./providers/registry.cjs')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { names } = require('./provider.cjs')

const periods = { once: 0, hourly: 3600000, daily: 86400000, weekly: 604800000 }
function check(value, message) {
  if (!value) throw new Error(message)
}
function localPath(value, directory) {
  check(
    typeof value === 'string' && path.isAbsolute(value) && !/^[/\\]{2}/.test(value),
    'Choose a local provider and folder.'
  )
  const real = fs.realpathSync(value)
  const stat = fs.statSync(real, { bigint: true })
  check(
    directory ? stat.isDirectory() : stat.isFile(),
    'Choose an existing provider and project folder.'
  )
  return [
    real,
    String(stat.dev),
    String(stat.ino),
    ...(directory ? [] : [String(stat.size), String(stat.mtimeNs)])
  ]
}
function createScheduler(
  db,
  { config, thread, send, confirm, notify, scratch, now = Date.now, automatic = true }
) {
  db.exec(`CREATE TABLE IF NOT EXISTS scheduled_tasks (
 id TEXT PRIMARY KEY, thread TEXT NOT NULL, provider INTEGER NOT NULL, prompt TEXT NOT NULL,
 cadence TEXT NOT NULL, due INTEGER NOT NULL, enabled INTEGER NOT NULL, scope TEXT NOT NULL,
 note TEXT NOT NULL, last_turn TEXT, last_at INTEGER
 )`)
  const all = db.prepare('SELECT * FROM scheduled_tasks ORDER BY enabled DESC,due,id')
  const get = db.prepare('SELECT * FROM scheduled_tasks WHERE id=?')
  const pause = db.prepare('UPDATE scheduled_tasks SET enabled=0,note=? WHERE id=?')
  const advance = db.prepare(
    'UPDATE scheduled_tasks SET enabled=?,due=?,note=?,scope=? WHERE id=? AND enabled=1 AND due=?'
  )
  const last = db.prepare('SELECT step,finished FROM turns WHERE id=? AND thread=?')
  let closed = false,
    reviewing = false,
    revision = 0
  function snapshot(job, due = job.due) {
    const t = thread(job.thread)
    check(!t.archived, 'Restore the thread before scheduling.')
    const profile = config()[job.provider]
    check(profile?.exe, 'Choose an executable in Providers first.')
    if (definitions[job.provider].registry)
      check(
        launchModes.includes(profile.launchMode),
        'Choose the ACP launch arguments in Providers first.'
      )
    const folder = t.folder || scratch
    return {
      due,
      thread: job.thread,
      provider: job.provider,
      cadence: job.cadence,
      prompt: job.prompt,
      folder,
      exe: profile.exe,
      launchMode: profile.launchMode,
      model: profile.model || '',
      profileId: profile.profileId || '',
      project: localPath(folder, true),
      binary: localPath(profile.exe, false)
    }
  }
  function list() {
    return all.all().map(({ scope, ...job }) => {
      const run = job.last_turn && last.get(job.last_turn, job.thread)
      return { ...job, lastStep: run?.step || null }
    })
  }
  function pauseThread(id) {
    revision++
    db.prepare(
      "UPDATE scheduled_tasks SET enabled=0,note='Thread archived' WHERE thread=? AND enabled=1"
    ).run(id)
  }
  function pauseProvider(index) {
    revision++
    db.prepare(
      "UPDATE scheduled_tasks SET enabled=0,note='Provider settings changed' WHERE provider=? AND enabled=1"
    ).run(index)
  }
  function tick(startup = false) {
    if (closed) return
    const time = now()
    for (const job of db
      .prepare('SELECT * FROM scheduled_tasks WHERE enabled=1 AND due<=? ORDER BY due')
      .all(time)) {
      try {
        const interval = periods[job.cadence]
        const scope = snapshot(job)
        check(Number.isSafeInteger(interval) && job.scope === JSON.stringify(scope), 'Schedule changed')
        const next = interval
          ? job.due + (Math.floor((time - job.due) / interval) + 1) * interval
          : job.due
        const prior = job.last_turn && last.get(job.last_turn, job.thread)
        const skip =
          startup || time - job.due > 15000
            ? 'Missed start'
            : prior && prior.finished === null
              ? 'Previous run still active'
              : ''
        const changed = advance.run(
          interval ? 1 : 0,
          next,
          skip || 'Start reserved',
          JSON.stringify({ ...scope, due: next }),
          job.id,
          job.due
        )
        if (!changed.changes || skip) continue
        const id = send(thread(job.thread), { provider: job.provider, task: true, prompt: job.prompt })
        db.prepare("UPDATE scheduled_tasks SET last_turn=?,last_at=?,note='Started' WHERE id=?").run(
          id,
          time,
          job.id
        )
      } catch {
        pause.run('Review required. Check project, provider and available run slots.', job.id)
      } finally {
        if (!startup) notify?.(job.thread)
      }
    }
  }
  async function invoke(input) {
    check(!closed, 'Scheduler closed.')
    if (input.op === 'list') return list()
    const existing = input.op === 'create' ? null : get.get(input.job)
    if (input.op !== 'create') check(existing, 'Schedule not found.')
    if (input.op === 'pause' || input.op === 'remove') {
      revision++
      if (input.op === 'pause') pause.run('Paused', existing.id)
      else db.prepare('DELETE FROM scheduled_tasks WHERE id=?').run(existing.id)
      return list()
    }
    check(input.op === 'create' || input.op === 'enable', 'Unknown scheduling action.')
    check(!reviewing, 'Finish the open schedule review first.')
    check(!existing?.enabled, 'Already enabled.')
    check(
      existing || db.prepare('SELECT count(*) AS count FROM scheduled_tasks').get().count < 100,
      'Remove an old task first (100 maximum).'
    )
    const job = existing || {
      id: randomUUID(),
      thread: input.thread,
      provider: input.provider,
      prompt: typeof input.prompt === 'string' ? input.prompt.trim() : '',
      cadence: input.cadence
    }
    check(
      typeof job.thread === 'string' && validProvider(job.provider),
      'Choose a thread and provider.'
    )
    check(
      typeof job.cadence === 'string' && Object.hasOwn(periods, job.cadence),
      'Choose a repeat interval.'
    )
    check(
      job.prompt.length > 0 &&
        job.prompt.length <= 600 &&
        !/[\p{Cf}\x00-\x09\x0b-\x1f\x7f]/u.test(job.prompt),
      'Enter 1 to 600 plain text characters.'
    )
    const due = input.due
    check(
      Number.isSafeInteger(due) && due > now() && due - now() <= 366 * 86400000,
      'Choose a future start within a year.'
    )
    const scope = snapshot(job, due)
    const t = thread(job.thread)
    const details = [
      'Read-only CLI request. Charges may apply. No thread history, resource grants or native session.',
      'Thread: ' + JSON.stringify(t.title) + ' (' + t.id + ')',
      'Folder: ' + scope.folder,
      'Provider: ' +
        names[job.provider] +
        ' · ' +
        (scope.model || 'CLI default model (may change outside hwork)'),
      'Executable: ' + scope.exe,
      'Start: ' + new Date(due).toString(),
      job.cadence === 'once'
        ? 'One run only.'
        : 'Repeat every ' + periods[job.cadence] / 3600000 + ' hours until paused or removed.',
      'Prompt:',
      job.prompt
    ].join('\n')
    const version = revision
    reviewing = true
    try {
      const approved = await confirm('Enable scheduled task?', details, 'Enable schedule')
      check(approved, 'Schedule cancelled.')
      check(
        !closed &&
          version === revision &&
          due > now() &&
          JSON.stringify(snapshot(job, due)) === JSON.stringify(scope),
        'Review expired. Check the new settings and try again.'
      )
      if (existing) {
        db.prepare(
          "UPDATE scheduled_tasks SET enabled=1,due=?,scope=?,note='Scheduled' WHERE id=?"
        ).run(due, JSON.stringify(scope), job.id)
      } else {
        db.prepare("INSERT INTO scheduled_tasks VALUES(?,?,?,?,?,?,1,?,'Scheduled',NULL,NULL)").run(
          job.id,
          job.thread,
          job.provider,
          job.prompt,
          job.cadence,
          due,
          JSON.stringify(scope)
        )
      }
      return list()
    } finally {
      reviewing = false
    }
  }
  tick(true)
  const timer = automatic ? setInterval(() => tick(), 5000) : null
  timer?.unref()
  return {
    invoke,
    tick,
    pauseThread,
    pauseProvider,
    close() {
      closed = true
      clearInterval(timer)
    }
  }
}
module.exports = { createScheduler }
