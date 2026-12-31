import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, renameSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDatabases } from '../electron/databases/index.cjs'
import { createVault } from '../electron/vault.cjs'
import { compileRead, plan } from '../electron/databases/query.cjs'

test('Reconnect rotates identity and SQLite cannot target the application catalog', async (t) => {
  const { dispatch, root } = fixture(t)
  await assert.rejects(
    dispatch('add', { engine: 'sqlite', name: 'private', file: join(root, 'database-catalog.sqlite') }),
    /outside/
  )
  const first = await dispatch('add', {
    name: 'Remote',
    engine: 'mysql',
    host: 'localhost',
    port: 3306,
    user: 'mock',
    database: 'test',
    password: 'secret'
  })
  await dispatch('lock', { id: first.id })
  await dispatch('unlock', { id: first.id, password: 'secret' })
  const [second] = await dispatch('list')
  assert.notEqual(first.session, second.session)
  await dispatch('delete', { id: first.id })
  await assert.rejects(dispatch('unlock', { id: first.id, password: 'secret' }), /not found/)
})

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-sql-'))
  const dispatch = createDatabases(root, { requestPassword: async () => 'synthetic' })
  t.after(async () => {
    await dispatch.close()
    rmSync(root, { recursive: true, force: true })
  })
  return { dispatch, root }
}
test('Real scratch SQLite queries, history, schema and scoped agent reads', async (t) => {
  const { dispatch } = fixture(t)
  const { id } = await dispatch('add', {
    name: 'Local',
    engine: 'sqlite',
    scratch: true,
    agentRead: true
  })
  const query = (sql, write = false) => dispatch('run', { id, sql, write, history: true })
  assert.deepEqual((await query("SELECT 'Connected' AS status;")).rows, [['Connected']])
  await query('CREATE TABLE events(id INTEGER PRIMARY KEY, kind TEXT)', true)
  await query("INSERT INTO events(kind) VALUES ('test'),('test'),('ok')", true)
  assert.deepEqual((await dispatch('schema', { id })).rows, [
    ['events', 'id', 'INTEGER'],
    ['events', 'kind', 'TEXT']
  ])
  const data = await dispatch('read', {
    id,
    sql: "select kind, count(*) as total from events where kind = 'test' group by kind order by total DESC limit 20;"
  })
  assert.deepEqual(data.rows, [['test', 2]])
  assert.equal((await dispatch('library', { id })).length, 1)
  await assert.rejects(query('DELETE FROM events'))
  await assert.rejects(dispatch('read', { id, sql: 'DELETE FROM events', write: true }))
  await assert.rejects(query('WITH x AS (SELECT 1) DELETE FROM events'))
  assert.deepEqual((await query('SELECT count(*) FROM events')).rows, [[3]])
  await dispatch('save', { id, title: 'all', sql: 'select * from events' })
  await dispatch('save', { id, title: 'all', sql: 'select kind from events' })
  await dispatch('clearHistory', { id })
  const library = await dispatch('library', { id })
  assert.equal(library.length, 1)
  assert.equal(library[0].sql, 'select kind from events')
  await dispatch('forget', { id, key: library[0].id })
  assert.deepEqual(await dispatch('library', { id }), [])
})
test('Agent restrictions fail closed and never inherit manual query authority', async (t) => {
  const { dispatch } = fixture(t)
  const { id } = await dispatch('add', { engine: 'sqlite', name: 'Private', scratch: true })
  await assert.rejects(
    dispatch('read', { id, agentRead: true, sql: 'select * from books' }),
    /disabled/
  )
  for (const sql of [
    'DELETE FROM books',
    'SELECT * FROM books; DELETE FROM books',
    'SELECT load_extension(1) FROM books',
    'SELECT * FROM books INTO OUTFILE x',
    'WITH x AS (DELETE FROM books RETURNING *) SELECT * FROM x'
  ]) {
    assert.throws(() => compileRead(sql, 'mysql', 100), sql)
  }
  for (const engine of ['mssql', 'mysql', 'postgres', 'sqlite']) {
    const query = plan(
      { agentRead: true, engine },
      'read',
      'SELECT * FROM books WHERE author = :author',
      true,
      { author: "O'Shea" }
    )
    assert.equal(query.write, false)
    assert.deepEqual(query.values, ["O'Shea"])
    assert.equal(query.text.includes('Shea'), false)
    assert.equal(query.max, 100)
  }
})
test('Rows, bytes and cancellation are bounded', async (t) => {
  const { dispatch } = fixture(t)
  const { id } = await dispatch('add', {
    name: 'Sample',
    engine: 'sqlite',
    scratch: true,
    agentRead: true
  })
  await dispatch('run', {
    id,
    write: true,
    sql: 'CREATE TABLE rows AS WITH RECURSIVE x(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM x WHERE n<1100) SELECT n FROM x'
  })
  const result = await dispatch('run', { id, sql: 'SELECT * FROM rows' })
  assert.equal(result.rows.length, 1000)
  assert.equal(result.truncated, true)
  const data = await dispatch('read', { id, sql: 'select * from rows' })
  assert.equal(data.rows.length, 100)
  assert.equal(data.truncated, true)
  const pending = dispatch('run', { id, sql: 'SELECT count(*) FROM rows a, rows b, rows c' })
  const ended = assert.rejects(pending, /Cancelled/)
  await dispatch('cancel', { id })
  await ended
})
test('Passwords are not persisted and identity changes require a new profile', async (t) => {
  const { dispatch, root } = fixture(t)
  const password = 'fake-only-secret'
  const profile = await dispatch('add', {
    name: 'Sample',
    engine: 'postgres',
    host: '127.0.0.1',
    port: 5432,
    user: 'test',
    database: 'demo',
    password
  })
  assert.equal(JSON.stringify(profile).includes(password), false)
  assert.equal(readFileSync(join(root, 'database-catalog.sqlite')).includes(password), false)
  await dispatch('lock', { id: profile.id })
  await assert.rejects(dispatch('schema', { id: profile.id }), /Unlock/)
  const sample = await dispatch('add', {
    engine: 'sqlite',
    name: 'scratch',
    scratch: true,
    agentRead: true
  })
  renameSync(sample.file, sample.file + '.backup')
  writeFileSync(sample.file, 'not sqlite')
  await assert.rejects(dispatch('read', { id: sample.id, sql: 'select * from events' }), /replaced/)
  await dispatch('delete', { id: sample.id })
  await assert.rejects(dispatch('schema', { id: sample.id }), /not found/)
  assert.equal(readFileSync(sample.file, 'utf8'), 'not sqlite')
})

test('password request receives validated metadata and cancellation leaves no profile', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-password-'))
  const dispatch = createDatabases(root, {
    requestPassword: async (p) => {
      assert.equal(p.host, 'localhost')
      assert.equal(p.password, undefined)
      throw new Error('Cancelled')
    }
  })
  t.after(async () => {
    await dispatch.close()
    rmSync(root, { recursive: true, force: true })
  })
  await assert.rejects(
    dispatch('add', {
      engine: 'mysql',
      name: 'local',
      user: 'test',
      host: 'localhost',
      database: 'demo',
      port: 3306,
      password: 'ignored'
    }),
    /Cancelled/
  )
  assert.deepEqual(await dispatch('list'), [])
})

test('a typed password is kept by the vault and never listed or stored with the profile', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-typed-'))
  const store = new Map()
  let asked = 0
  const vault = createVault('', {
    store,
    prompt: async () => {
      asked++
      return null
    }
  })
  const dispatch = createDatabases(root, { vault })
  t.after(async () => {
    await dispatch.close()
    vault.close()
    rmSync(root, { recursive: true, force: true })
  })
  const fields = {
    engine: 'mysql',
    name: 'local',
    user: 'test',
    host: 'localhost',
    database: 'demo',
    port: 3306
  }
  const typed = (secret, remember) => ({ credential: { secret, remember } })
  const first = await dispatch('add', { ...fields, ...typed('synthetic-one', true) })
  assert.ok(first.unlocked)
  assert.equal(store.get(first.id), 'synthetic-one')
  assert.ok(!JSON.stringify([first, await dispatch('list')]).includes('synthetic-one'))
  const catalog = readdirSync(root).filter((name) => name.startsWith('database-catalog'))
  assert.ok(catalog.length)
  for (const name of catalog) assert.ok(!readFileSync(join(root, name)).includes('synthetic-one'))

  await dispatch('edit', { id: first.id, name: 'renamed' })
  assert.equal(store.get(first.id), 'synthetic-one')
  await dispatch('edit', { id: first.id, ...typed('synthetic-two', false) })
  assert.equal(store.has(first.id), false)
  assert.equal(await vault.get(first.id), 'synthetic-two')

  const copy = await dispatch('add', { ...fields, name: 'copy', source: first.id })
  assert.ok(copy.unlocked)
  assert.equal(asked, 0)
  await assert.rejects(
    dispatch('add', { ...fields, host: 'other.test', source: first.id }),
    /Unlock cancelled/
  )
  await assert.rejects(
    dispatch('test', { ...fields, host: 'other.test', source: first.id }),
    /Cancelled/
  )
  assert.equal(asked, 2)

  const moved = await dispatch('edit', { id: first.id, host: 'other.test' })
  assert.equal(moved.unlocked, false)
  assert.equal(vault.has(first.id), false)
  const empty = await dispatch('edit', { id: first.id, ...typed('', true) })
  assert.ok(empty.unlocked)
  assert.equal(store.get(first.id), '')
})
