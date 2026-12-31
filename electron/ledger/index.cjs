const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Worker } = require('node:worker_threads')
const { span } = require('./report.cjs')

const day = 86400000
/** A person looks at Usage now and then, so the thread and its memory go away in between. */
const rest = 90000
/** How long a finished read stays good enough when the screen opens again. */
const fresh = 60000

/** Where the CLIs of this computer keep their sessions, by provider index. */
function homes(env = process.env) {
  const codex = env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex')
  const claude = env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), '.claude')
  return [
    { provider: 0, folder: path.join(codex, 'sessions') },
    { provider: 0, folder: path.join(codex, 'archived_sessions') },
    { provider: 1, folder: path.join(claude, 'projects') }
  ]
}

/** Runs the reading and adding up in a worker, because the files of a busy month take gigabytes. */
function createLedger({ root, roots, changed = () => {} }) {
  const calls = new Map()
  let worker
  let next = 0
  let timer
  let state = { reading: false, done: 0, total: 0, failed: 0 }
  let read = { at: 0, since: Infinity }
  /** A longer period asked for while a shorter one is still being read. */
  let wider
  let reading = Infinity
  const present = () => roots.filter(({ folder }) => fs.existsSync(folder))

  function drop(error) {
    worker = undefined
    for (const { reject } of calls.values()) reject(error)
    calls.clear()
  }
  function start() {
    if (worker) return worker
    const thread = new Worker(path.join(__dirname, 'worker.cjs'), {
      workerData: { file: path.join(root, 'usage.sqlite'), roots: present() },
      resourceLimits: { maxOldGenerationSizeMb: 512 }
    })
    thread.on('message', ({ id, value, error, progress }) => {
      if (progress) {
        state = { ...state, ...progress }
        return changed(state)
      }
      const waiting = calls.get(id)
      calls.delete(id)
      if (error === undefined) waiting?.resolve(value)
      else waiting?.reject(Error(error))
    })
    const gone = () => worker === thread && drop(Error('The usage reader stopped. Try again.'))
    thread.on('error', gone)
    thread.on('exit', gone)
    worker = thread
    return worker
  }
  function ask(op, body) {
    clearTimeout(timer)
    const id = ++next
    start().ref()
    const answer = new Promise((resolve, reject) => {
      calls.set(id, { resolve, reject })
      worker.postMessage({ id, op, ...body })
    })
    return answer.finally(() => {
      clearTimeout(timer)
      if (calls.size) return
      worker?.unref()
      timer = setTimeout(close, rest)
      timer.unref()
    })
  }
  /** Starts reading what is new and returns at once. `changed` follows the progress. */
  function refresh(days, force) {
    const now = Date.now()
    // The span to compare with is read as well.
    const since = days ? span(days, now).before - day : 0
    if (!present().length) return state
    if (state.reading) {
      if (since < Math.min(reading, wider?.since ?? Infinity)) wider = { days, since }
      return state
    }
    if (!force && now - read.at < fresh && since >= read.since) return state
    reading = since
    state = { reading: true, done: 0, total: 0, failed: 0 }
    ask('scan', { since })
      .then(
        (result) => {
          read = { at: Date.now(), since: Math.min(since, read.since) }
          state = { ...state, reading: false, failed: result?.failed ?? 0 }
        },
        () => (state = { ...state, reading: false, failed: state.failed + 1 })
      )
      .then(() => {
        const more = wider
        wider = undefined
        if (more && worker) refresh(more.days, true)
        changed(state)
      })
    return state
  }
  async function close() {
    clearTimeout(timer)
    const thread = worker
    if (!thread) return
    worker = undefined
    const ended = new Promise((done) => thread.once('exit', done))
    thread.ref()
    thread.postMessage({ op: 'close' })
    await ended
    for (const { reject } of calls.values()) reject(Error('hwork is closing.'))
    calls.clear()
  }
  return {
    refresh,
    status: () => state,
    available: () => present().length > 0,
    report: (query, prices, cells, now) => ask('report', { query, prices, cells, now }),
    close
  }
}
module.exports = { createLedger, homes }
