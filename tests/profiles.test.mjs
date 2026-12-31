import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createProfiles } from '../electron/profiles.cjs'

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-profiles-'))
  const db = new DatabaseSync(':memory:')
  const file = path.join(root, 'provider.exe')
  fs.writeFileSync(file, 'inert')
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)')
  db.prepare("INSERT INTO settings VALUES ('providers',?)").run(
    JSON.stringify([
      { exe: file, model: 'first' },
      { exe: '', model: '' },
      { exe: '', model: '' }
    ])
  )
  const config = () =>
    JSON.parse(db.prepare("SELECT value FROM settings WHERE key='providers'").get().value)
  const events = []
  const host = { test: true, pick: async () => file }
  const runs = new Map()
  const scheduler = { pauseProvider: (i) => events.push('pause-' + i) }
  const sessions = { invalidate: (i) => events.push('clear-' + i) }
  const init = () => createProfiles(db, { config, host, runs, scheduler, sessions })
  const { invoke } = init()
  const api = (op, p = {}) => invoke({ op, provider: 0, revision: 0, id: 'default-0', ...p })
  t.after(() => {
    db.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { events, config, api, runs, init, host, file, scheduler }
}

test('named presets preserve old defaults, survive restart and invalidate only on active changes', async (t) => {
  const { api, config, events, init } = setup(t)
  const list = await api('list')
  assert.equal(list.groups[0].entries[0].available, true)
  assert.equal(list.groups[1].entries[0].available, false)
  const created = await api('save', { name: 'Review', model: 'new/model', id: null, from: 'default-0' })
  const id = created.selected
  assert.equal(config()[0].model, 'first')
  assert.deepEqual(events, [])
  assert.equal((await init().invoke({ op: 'list' })).groups[0].entries.length, 2)
  await assert.rejects(api('activate', { id }), /Refresh/)
  await api('activate', { id, revision: 1 })
  assert.equal(config()[0].model, 'new/model')
  assert.equal(config()[0].profileId, id)
  assert.deepEqual(events, ['clear-0', 'pause-0'])
  await assert.rejects(api('remove', { id, revision: 2 }), /Activate/)
  await api('remove', { revision: 2 })
  assert.equal((await api('list')).groups[0].entries.length, 1)
  assert.equal(events.length, 2)
})

test('runtime selection requires the same provider and a fresh native pick', async (t) => {
  const { api, config, file, host } = setup(t)
  const { token } = await api('browse', { provider: 1 })
  await assert.rejects(
    api('save', { provider: 2, id: 'default-2', name: 'Test', model: '', token }),
    /Choose/
  )
  await api('save', { provider: 1, id: 'default-1', name: 'Test', model: '', token, exe: 'untrusted' })
  assert.equal(config()[1].exe, file)
  await assert.rejects(
    api('save', { provider: 1, revision: 1, id: 'default-1', name: 'Test', model: '', token }),
    /Choose/
  )
  host.pick = async () => null
  assert.equal(await api('browse', { revision: 1 }), null)
  fs.unlinkSync(file)
  assert.equal((await api('list')).groups[1].entries[0].available, false)
  await assert.rejects(api('activate', { provider: 1, revision: 1, id: 'default-1' }), /available/)
})

test('disable and enable protect running work and retain the selected path', async (t) => {
  const { api, runs, file, config, events } = setup(t)
  runs.set('turn', { provider: 0 })
  await assert.rejects(api('enable', { value: false }), /Stop active/)
  assert.equal(config()[0].exe, file)
  assert.deepEqual(events, [])
  runs.clear()
  await api('enable', { value: false })
  assert.equal(config()[0].exe, '')
  assert.equal(config()[0].disabled, true)
  await api('enable', { value: true, revision: 1 })
  assert.equal(config()[0].exe, file)
  assert.equal(config()[0].disabled, false)
  assert.equal(events.length, 4)
})

test('invalid model, duplicate names, renderer paths and failed commits cannot override the runtime', async (t) => {
  const { api, config, file, scheduler } = setup(t)
  await assert.rejects(api('save', { model: '--bad', name: 'test' }), /valid model/)
  await assert.rejects(
    api('save', { model: 'test', name: 'Default', id: null, from: 'default-0' }),
    /another configuration/
  )
  await api('save', { model: 'first', name: 'Renamed', exe: 'untrusted' })
  assert.equal(config()[0].exe, file)
  scheduler.pauseProvider = () => {
    throw new Error('failure')
  }
  await assert.rejects(api('save', { revision: 1, model: 'other', name: 'Another' }), /failure/)
  assert.equal(config()[0].name, 'Renamed')
  assert.equal((await api('list')).revision, 1)
})
