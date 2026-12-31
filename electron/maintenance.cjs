const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { Worker, workerData, parentPort } = require('node:worker_threads')

const maxBytes = 32 * 1024 * 1024
const maxChats = 5000
const maxTurns = 50000
const format = 'hwork.chats.v1'
const large = 'Chat archives are limited to 32 MiB, 5,000 chats and 50,000 turns.'
const invalid = 'Invalid or unsupported hwork chat archive.'
const secret =
  /-----BEGIN [^-\n]*PRIVATE KEY-----|(?:^|[\s"'])(?:sk-[\w-]{20,}|gh[pousr]_[\da-z]{20,}|github_pat_[\w]{20,}|AKIA[\dA-Z]{16}|xox[baprs]-[\w-]{10,})|(?:basic|bearer)\s+\S{8,}|(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^/\s:@]+:[^/\s@]+@|(?:password|passwd|access[_-]?token|api[_-]?key|private[_-]?key|client[_-]?secret|secret[_-]?key|token|secret)["']?\s*[:=]\s*["']?[^\s"'\x60,;{}]{3,}/im
class ArchiveError extends Error {}
function ensure(value, message = invalid) {
  if (!value) throw new ArchiveError(message)
}
function checkPath(file) {
  ensure(
    typeof file === 'string' &&
      path.isAbsolute(file) &&
      !/^[/\\]{2}/.test(file) &&
      path.extname(file).toLowerCase() === '.hwork' &&
      !path.basename(file).includes(':'),
    'Choose a local .hwork file.'
  )
  ensure(!/^[/\\]{2}/.test(fs.realpathSync(path.dirname(file))), 'Choose a local destination.')
}
function exact(value, names) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((k) => Object.hasOwn(value, k))
  )
}
function clean(value, summary) {
  ensure(typeof value === 'string' && value.length <= 4000000)
  if (!secret.test(value)) return value
  summary.redacted++
  return '[Potential credential removed]'
}
function turn(row, summary) {
  ensure(++summary.turns <= maxTurns, large)
  ensure(
    exact(row, ['prompt', 'text', 'at']) &&
      Number.isSafeInteger(row.at) &&
      row.at >= 0 &&
      row.at < 8640000000000000
  )
  return { prompt: clean(row.prompt, summary), text: clean(row.text, summary), at: row.at }
}
function readArchive(file) {
  checkPath(file)
  const info = fs.lstatSync(file)
  ensure(info.isFile() && !info.isSymbolicLink())
  ensure(info.size > 0 && info.size <= maxBytes, large)
  const fd = fs.openSync(file, 'r')
  let archive
  try {
    const buffer = Buffer.alloc(info.size)
    ensure(fs.readSync(fd, buffer) === info.size && fs.fstatSync(fd).size === info.size)
    archive = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
  } finally {
    fs.closeSync(fd)
  }
  ensure(
    exact(archive, ['format', 'chats']) &&
      archive.format === format &&
      Array.isArray(archive.chats) &&
      archive.chats.length
  )
  ensure(archive.chats.length <= maxChats, large)
  const summary = { chats: archive.chats.length, turns: 0, redacted: 0 }
  const chats = archive.chats.map((chat) => {
    ensure(
      exact(chat, ['title', 'turns']) &&
        typeof chat.title === 'string' &&
        chat.title.length <= 120 &&
        Array.isArray(chat.turns) &&
        chat.turns.length
    )
    const title = clean(chat.title, summary)
    return { title, turns: chat.turns.map((row) => turn(row, summary)) }
  })
  return { summary, chats }
}
function writeArchive(db, file) {
  checkPath(file)
  const summary = { chats: 0, turns: 0, redacted: 0 }
  const fd = fs.openSync(file, 'wx', 0o600)
  let bytes = 0
  function write(chunk) {
    const data = Buffer.from(chunk)
    bytes += data.length
    ensure(bytes <= maxBytes, large)
    ensure(fs.writeSync(fd, data) === data.length, 'Incomplete write.')
  }
  try {
    const rows = db.prepare(
      "SELECT t.id,t.title,v.prompt,v.text,v.started AS at FROM threads t JOIN turns v ON t.id=v.thread WHERE v.task=0 AND v.finished IS NOT NULL AND v.step IN ('Done','Imported') AND NOT EXISTS(SELECT 1 FROM learn_helpers h WHERE h.thread=t.id AND h.kind='examiner') ORDER BY t.rowid,v.rowid"
    )
    write('{"format":"' + format + '","chats":[')
    let current
    for (const { id, title, ...row } of rows.iterate()) {
      if (current !== id) {
        ensure(++summary.chats <= maxChats, large)
        if (current) write(']},')
        write('{"title":' + JSON.stringify(clean(title.slice(0, 120), summary)) + ',"turns":[')
        current = id
      } else write(',')
      write(JSON.stringify(turn(row, summary)))
    }
    ensure(summary.chats, 'There are no finished chats to export.')
    write(']}]}')
    fs.fsyncSync(fd)
    return summary
  } catch (e) {
    fs.ftruncateSync(fd, 0)
    throw e
  } finally {
    fs.closeSync(fd)
  }
}
function inspectFile({ op, workspace, file }) {
  if (op === 'restore') return readArchive(file)
  const db = new DatabaseSync(workspace, { readOnly: true, allowExtension: false })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=1500')
    if (op === 'export') return writeArchive(db, file)
    if (op === 'integrity')
      return { ok: db.prepare('PRAGMA integrity_check(1)').get().integrity_check === 'ok' }
    throw new ArchiveError('Unknown check.')
  } finally {
    db.close()
  }
}
if (workerData?.hworkMaintenance === true) {
  try {
    parentPort.postMessage({ value: inspectFile(workerData) })
  } catch (error) {
    const message =
      error instanceof ArchiveError
        ? error.message
        : error.code === 'EEXIST'
          ? 'Destination already exists. Choose a new file.'
          : workerData.op === 'restore'
            ? invalid
            : 'Workspace operation failed. Check file permissions and available space.'
    parentPort.postMessage({ error: message })
  }
}
function work(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { hworkMaintenance: true, ...data },
      resourceLimits: { maxOldGenerationSizeMb: 192 }
    })
    worker.once('message', (msg) => (msg.error ? reject(new Error(msg.error)) : resolve(msg.value)))
    worker.once('error', () => reject(new Error('Maintenance worker failed.')))
    worker.once('exit', () => reject(new Error('Maintenance worker exited before returning a result.')))
  })
}
function restore(db, chats) {
  const insert = db.prepare(
    "INSERT INTO threads(id,folder,title,provider,draft,updated,archived) VALUES(?,'',?,0,'',?,1)"
  )
  const add = db.prepare(
    "INSERT INTO turns(id,thread,task,provider,prompt,text,step,tokens,error,started,finished) VALUES(?,?,0,0,?,?,'Imported',0,'',?,?)"
  )
  let first
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const chat of chats) {
      const id = randomUUID()
      first ??= id
      insert.run(id, chat.title || 'Restored chat', Date.now())
      for (const row of chat.turns) add.run(randomUUID(), id, row.prompt, row.text, row.at, row.at)
    }
    db.exec('COMMIT')
    return first
  } catch {
    db.exec('ROLLBACK')
    throw new Error('Restore failed. No chats were imported.')
  }
}
function size(file) {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}
function executableAvailable({ exe }) {
  try {
    return (
      typeof exe === 'string' &&
      path.isAbsolute(exe) &&
      !/^[/\\]{2}/.test(exe) &&
      fs.statSync(exe, { throwIfNoEntry: false })?.isFile() === true
    )
  } catch {
    return false
  }
}
function createMaintenance(db, { root, config, pick, save, confirm, notify }) {
  const workspace = path.join(root, 'workspace.sqlite')
  let active = false
  return async (op) => {
    if (op === 'summary') {
      const stats = db
        .prepare(
          'SELECT count(*) AS threads,coalesce(sum(archived),0) AS archived,(SELECT count(*) FROM projects) AS projects,(SELECT count(*) FROM turns) AS turns FROM threads'
        )
        .get()
      return {
        ...stats,
        bytes: size(workspace) + size(workspace + '-wal'),
        catalog: size(path.join(root, 'database-catalog.sqlite')),
        platform: process.platform + ' ' + process.arch,
        electron: process.versions.electron || 'Unavailable',
        node: process.versions.node,
        sqlite: process.versions.sqlite,
        available: config().map(executableAvailable)
      }
    }
    ensure(!active, 'Another maintenance action is running.')
    active = true
    try {
      if (op === 'integrity') return await work({ workspace, op })
      if (op === 'export') {
        const file = await save()
        if (!file) return null
        if (
          !(await confirm(
            'Export all completed chats?',
            'This plaintext file includes archived, CLI session and prompt-only messages. Automatic redaction may miss sensitive information or remove entire fields. Protect the file.\n\n' +
              file,
            'Export chats'
          ))
        )
          return null
        return await work({ workspace, file, op })
      }
      if (op === 'restore') {
        const file = await pick('openFile', ['hwork'])
        if (!file) return null
        const { summary, chats } = await work({ workspace, file, op })
        if (
          !(await confirm(
            'Restore archived scratch copies?',
            file +
              '\n\n' +
              summary.chats +
              ' chats · ' +
              summary.turns +
              ' turns · ' +
              summary.redacted +
              ' fields redacted.\nExisting threads stay unchanged. Repeated restores create separate copies.',
            'Restore copies'
          ))
        )
          return null
        const id = restore(db, chats)
        notify?.(id)
        return summary
      }
      throw new Error('Unknown maintenance operation.')
    } finally {
      active = false
    }
  }
}
module.exports = { createMaintenance }
