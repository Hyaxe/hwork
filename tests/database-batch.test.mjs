import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { createDatabases } from '../electron/databases/index.cjs'
import { createVault } from '../electron/vault.cjs'
import { createUI } from '../server/ui.cjs'
function fixture(t, options) {
  const base = mkdtempSync(join(tmpdir(), 'hwork-batch-')),
    root = join(base, 'profile'),
    file = join(base, 'test.db')
  const db = createDatabases(root, options)
  t.after(async () => {
    await db.close()
    rmSync(base, { recursive: true, force: true, maxRetries: 3 })
  })
  return { db, file }
}
test('apply confirms once, identifies a failed change and preserves all rows on rollback', async (t) => {
  let confirms = 0,
    accept = true
  const { db } = fixture(t, {
    ui: {
      confirm: async () => {
        confirms++
        return accept
      }
    }
  })
  const { id } = await db('add', { engine: 'sqlite', scratch: true, name: 'Batch' })
  const run = (sql, write = true) => db('run', { id, sql, write })
  await run(
    "CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT 'New', owner INTEGER REFERENCES people(id))"
  )
  await run('CREATE UNIQUE INDEX names ON people(name,id)')
  await run("INSERT INTO people VALUES(1,'Ada',NULL),(2,'Bob',1)")
  await db('edit', { id, environment: 'production' })
  const [table] = (await db('schema', { id })).tables
  assert.deepEqual(table.indexes, [{ name: 'names', columns: ['name', 'id'], unique: true }])
  assert.equal(table.columns[1].default, "'New'")
  assert.equal(table.columns[1].nullable, false)
  assert.equal(table.foreignKeys[0].schema, '')
  const changes = [
    { action: 'deleteRow', key: { id: 2 } },
    { action: 'update', key: { id: 1 }, values: { name: 'Alice' } },
    { action: 'insert', values: { id: 1, name: 'C' } }
  ]
  const apply = () => db('apply', { id, table: 'people', changes })
  await assert.rejects(apply(), (e) => e.detail.change === 3 && e.message.includes('Change 3'))
  assert.equal(confirms, 1)
  assert.deepEqual((await run('SELECT name FROM people ORDER BY id', false)).rows, [['Ada'], ['Bob']])
  changes[2].values.id = 3
  accept = false
  await assert.rejects(apply(), /Cancelled/)
  accept = true
  assert.equal((await apply()).affected, 3)
  assert.equal(confirms, 3)
  assert.deepEqual((await run('SELECT name FROM people ORDER BY id', false)).rows, [['Alice'], ['C']])
  await assert.rejects(apply(), (e) => e.detail.change === 1)
})
test('test drafts leave no profile or stored password and verify SQLite contents', async (t) => {
  const store = new Map(),
    vault = createVault('', {
      store,
      prompt: async (label, temporary) => {
        assert.ok(temporary)
        return { secret: 'synthetic', remember: true }
      }
    })
  const { db, file } = fixture(t, {
    vault,
    servers: Object.assign(async () => [{ id: 'local' }], {
      forward: async () => {
        throw Error('Synthetic stop')
      }
    })
  })
  new DatabaseSync(file).close()
  assert.ok(await db('test', { engine: 'sqlite', file }))
  writeFileSync(file, 'invalid database')
  await assert.rejects(db('test', { engine: 'sqlite', file }))
  await assert.rejects(
    db('test', {
      engine: 'postgres',
      user: 'u',
      host: '127.0.0.1',
      database: 'demo',
      port: 5432,
      serverId: 'local'
    }),
    /Synthetic stop/
  )
  assert.deepEqual(await db('list'), [])
  assert.equal(store.size, 0)
  vault.close()
})
test('query diagnostics refer to the original statement after parameter binding', async (t) => {
  const { db } = fixture(t)
  const { id } = await db('add', { engine: 'sqlite', scratch: true, name: 'Test' })
  const sql = 'SELECT :number,\nmissing'
  await assert.rejects(
    db('run', { id, sql, params: { number: 1 } }),
    (e) =>
      e.detail.position === sql.indexOf('missing') + 1 &&
      e.detail.line === 2 &&
      e.detail.message === e.message
  )
})
test('a key cut at a NUL never reaches another row', async (t) => {
  const { db } = fixture(t, { ui: { confirm: async () => true } })
  const { id } = await db('add', { engine: 'sqlite', scratch: true, name: 'Keys' })
  const run = (sql, write = true) => db('run', { id, sql, write })
  await run('CREATE TABLE codes(code TEXT, part INTEGER, note TEXT, PRIMARY KEY(code, part))')
  await run("INSERT INTO codes VALUES('a',1,'x'),('a'||char(0)||'b',1,'y'),('a',2,'z'),('c',1,'w')")
  await db('schema', { id })
  const erase = (code, part) =>
    db('apply', { id, table: 'codes', changes: [{ action: 'deleteRow', key: { code, part } }] })
  await assert.rejects(erase('a', 1), /Expected one matching row/)
  const single = { id, table: 'codes', key: { code: 'a', part: 1 }, values: { note: 'changed' } }
  assert.equal((await db('update', single)).affected, 0)
  assert.equal((await erase('a', 2)).affected, 1)
  assert.equal((await erase('c', 1)).affected, 1)
  assert.deepEqual((await run('SELECT note FROM codes ORDER BY note', false)).rows, [['x'], ['y']])
})
test('a table cut by the column limit cannot be edited by half a key', async (t) => {
  const { db } = fixture(t, { ui: { confirm: async () => true } })
  const { id } = await db('add', { engine: 'sqlite', scratch: true, name: 'Wide' })
  const run = (sql) => db('run', { id, sql, write: true })
  const wide = (count) => Array.from({ length: count }, (_, i) => 'c' + i).join(',')
  await run('CREATE TABLE a1(' + wide(1500) + ')')
  await run('CREATE TABLE a2(' + wide(1499) + ')')
  await run('CREATE TABLE z(a INTEGER, b INTEGER, PRIMARY KEY(a,b))')
  await run('INSERT INTO z VALUES(1,1),(1,2)')
  const { truncated, tables } = await db('schema', { id })
  assert.ok(truncated)
  assert.ok(tables.at(-1).columns.every((c) => !c.primary))
  await assert.rejects(db('deleteRow', { id, table: 'z', key: { a: 1, b: 1 } }), /primary key/)
})
test('pending changes are refused once the connection points elsewhere', async (t) => {
  const { db } = fixture(t, { ui: { confirm: async () => true } })
  const { id, endpoint } = await db('add', { engine: 'sqlite', scratch: true, name: 'Endpoint' })
  await db('run', { id, sql: 'CREATE TABLE t(id INTEGER PRIMARY KEY)', write: true })
  await db('schema', { id })
  const apply = (endpoint) =>
    db('apply', { id, endpoint, table: 't', changes: [{ action: 'insert', values: { id: 1 } }] })
  await assert.rejects(apply('another'), /another database/)
  await db('edit', { id, name: 'Renamed' })
  await db('schema', { id })
  assert.equal((await db('list'))[0].endpoint, endpoint)
  assert.equal((await apply(endpoint)).affected, 1)
})
test('cancel names its request and closes the confirmation', async (t) => {
  const events = []
  const ui = createUI(
    (event) => events.push(event),
    () => true
  )
  const { db } = fixture(t, { ui })
  const { id } = await db('add', { engine: 'sqlite', scratch: true, name: 'Cancel' })
  await db('run', { id, sql: 'CREATE TABLE t(id INTEGER)', write: true })
  const drop = db('run', { id, sql: 'DROP TABLE t', write: true, request: 'mine' })
  while (!events.length) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(await db('cancel', { id, request: 'other' }), false)
  assert.equal((await ui.invoke('pending')).length, 1)
  assert.equal('signal' in events[0].request, false)
  assert.equal(await db('cancel', { id, request: 'mine' }), true)
  await assert.rejects(drop, /Cancelled/)
  assert.deepEqual(await ui.invoke('pending'), [])
  assert.equal(events.at(-1).event, 'interaction-closed')
})
