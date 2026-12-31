import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createScheduler } from '../electron/scheduler.cjs'

const hour = 3600000
function setup(t) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE turns(id TEXT,thread TEXT,step TEXT,finished INTEGER)')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-schedule-'))
  const exe = path.join(folder, 'stub.exe')
  fs.writeFileSync(exe, 'nonexecutable test')
  const row = { id: 'chat', title: 'Client logs', folder }
  const profile = { exe, model: 'example' }
  const state = { time: Date.UTC(2026, 4, 2), allow: true, runs: [], reviews: [], row, profile, db }
  const options = {
    automatic: false,
    now: () => state.time,
    thread: (id) => {
      assert.equal(id, row.id)
      return row
    },
    config: () => [profile],
    confirm: async (...args) => {
      state.reviews.push(args)
      return state.allow
    },
    send: (thread, p) => {
      assert.equal(thread, row)
      if (state.failure) throw new Error('Busy')
      const id = 'turn' + state.runs.length
      state.runs.push(p)
      db.prepare('INSERT INTO turns VALUES(?,?,?,?)').run(id, row.id, 'Running', null)
      return id
    }
  }
  state.restart = () => {
    state.scheduler?.close()
    state.scheduler = createScheduler(db, options)
  }
  state.restart()
  state.request = (op, details = {}) => state.scheduler.invoke({ op, ...details })
  state.create = (data = {}) =>
    state.request('create', {
      thread: row.id,
      provider: 0,
      prompt: 'Check tests',
      cadence: 'once',
      due: state.time + 10000,
      ...data
    })
  state.next = (ms = 10000) => {
    state.time += ms
    state.scheduler.tick()
  }
  state.finish = () => db.exec("UPDATE turns SET step='Done',finished=1")
  t.after(() => {
    state.scheduler.close()
    db.close()
    fs.rmSync(folder, { recursive: true, force: true })
  })
  return state
}

test('explicit review, trusted provider details and fixed task payload', async (t) => {
  const s = setup(t)
  s.allow = false
  await assert.rejects(s.create(), /cancelled/)
  assert.deepEqual(await s.request('list'), [])
  s.allow = true
  const [job] = await s.create({ write: true, native: true, task: false, folder: 'ignored' })
  const [message, detail, button] = s.reviews.at(-1)
  assert.match(message, /Enable/)
  for (const value of [
    'Client logs',
    'Check tests',
    s.row.folder,
    s.profile.exe,
    s.profile.model,
    'Codex',
    'One run'
  ])
    assert.ok(detail.includes(value))
  assert.equal(button, 'Enable schedule')
  assert.equal(job.scope, undefined)
  s.next()
  s.next(hour)
  assert.deepEqual(s.runs, [{ provider: 0, prompt: 'Check tests', task: true }])
  const [done] = await s.request('list')
  assert.equal(done.enabled, 0)
  assert.equal(done.lastStep, 'Running')
  s.finish()
  assert.equal((await s.request('list'))[0].lastStep, 'Done')
})
test('restart and sleep skip old runs without catch-up', async (t) => {
  const s = setup(t)
  await s.create()
  await s.create({ cadence: 'hourly' })
  s.time += 10000 + 3 * hour
  s.restart()
  const [recurring, single] = await s.request('list')
  assert.equal(single.enabled, 0)
  assert.equal(recurring.due, s.time + hour)
  assert.equal(s.runs.length, 0)
  s.next(hour * 2)
  assert.equal(s.runs.length, 0)
  s.next(hour)
  assert.equal(s.runs.length, 1)
  s.next(hour)
  assert.equal(s.runs.length, 1)
  s.finish()
  s.next(hour)
  assert.equal(s.runs.length, 2)
})
test('review identifies a configurable model default and the approval covers the saved prompt', async (t) => {
  const s = setup(t)
  s.profile.model = ''
  await s.create()
  assert.match(s.reviews[0][1], /CLI default model \(may change outside hwork\)/)
  s.db.exec("UPDATE scheduled_tasks SET prompt='Changed after approval'")
  s.next()
  assert.equal(s.runs.length, 0)
  assert.equal((await s.request('list'))[0].enabled, 0)
})
test('profile, executable, archive or folder change blocks reviewed run', async (t) => {
  const s = setup(t)
  for (const change of [
    () => (s.profile.model = 'other'),
    () => fs.writeFileSync(s.profile.exe, 'different fixture executable'),
    () => (s.row.archived = true),
    () => (s.row.folder = os.tmpdir()),
    () => (s.failure = true)
  ]) {
    const [job] = await s.create()
    const folder = s.row.folder
    change()
    s.next()
    assert.equal(s.runs.length, 0)
    assert.equal((await s.request('list')).find((j) => j.id === job.id).enabled, 0)
    s.row.archived = false
    s.row.folder = folder
  }
})
test('pause, re-enable with new review, remove and close', async (t) => {
  const s = setup(t)
  const [{ id: job }] = await s.create({ cadence: 'weekly' })
  await s.request('pause', { job })
  s.next()
  assert.equal(s.runs.length, 0)
  s.allow = false
  await assert.rejects(s.request('enable', { job, due: s.time + 10000 }), /cancelled/)
  s.allow = true
  await s.request('enable', { job, due: s.time + 10000, prompt: 'replacement' })
  s.next()
  assert.equal(s.runs[0].prompt, 'Check tests')
  s.scheduler.pauseProvider(0)
  assert.equal((await s.request('list'))[0].enabled, 0)
  await s.request('remove', { job })
  assert.deepEqual(await s.request('list'), [])
  await s.create()
  s.scheduler.close()
  s.next()
  assert.equal(s.runs.length, 1)
})
test('input validation and review races fail closed', async (t) => {
  const s = setup(t)
  for (const data of [
    { due: 0 },
    { provider: 9 },
    { cadence: '__proto__' },
    { prompt: '' },
    { prompt: '\u202ecommand' }
  ])
    await assert.rejects(s.create(data))
  assert.equal(s.reviews.length, 0)
  const pending = s.create()
  s.scheduler.pauseThread('chat')
  await assert.rejects(pending, /expired/)
  const editing = s.create()
  s.profile.model = 'updated'
  await assert.rejects(editing, /expired/)
  assert.deepEqual(await s.request('list'), [])
})
