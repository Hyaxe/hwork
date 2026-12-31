import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDatabases } from '../electron/databases/index.cjs'
import { decode, encode } from '../electron/databases/values.cjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-engine-'))
  const state = { answer: true, asked: [], picked: null, events: [] }
  const dispatch = createDatabases(join(root, 'profile'), {
    requestPassword: async () => 'synthetic',
    pickFile: async () => state.picked,
    push: (event) => state.events.push(event),
    ui: {
      confirm: async (request) => {
        state.asked.push(request)
        return state.answer
      }
    }
  })
  t.after(async () => {
    await dispatch.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const engine = async (id, channel, args = {}) =>
    decode(await dispatch('engine', { id, channel, args: encode(args) }))
  const query = (id, sql) =>
    engine(id, 'raw-query', { query: sql, schema: 'main', tabUid: 'tab', autocommit: true })
  return { root, state, dispatch, engine, query }
}

test('Values that JSON cannot hold survive the trip', () => {
  const value = {
    when: new Date('2026-01-02T03:04:05.006Z'),
    bytes: Buffer.from([0, 255]),
    big: 9007199254740993n,
    odd: [NaN, null],
    chosen: new Set(['main']),
    trap: { $date: 'text' }
  }
  assert.deepEqual(decode(JSON.parse(JSON.stringify(encode(value)))), value)
})

for (const name of ['sqlite', 'duckdb'])
  test('Engine session on ' + name, async (t) => {
    const { dispatch, engine, query, state } = fixture(t)
    const { id } = await dispatch('add', { name: 'Local', engine: name, scratch: true })
    const { structure } = decode(await dispatch('connect', { id }))
    assert.ok(structure.some((schema) => schema.name === 'main'))
    assert.equal((await dispatch('list'))[0].state, 'open')

    const script = await query(
      id,
      "CREATE TABLE items(id INTEGER PRIMARY KEY, name VARCHAR(20)); INSERT INTO items VALUES (1,'a'),(2,'b'); SELECT * FROM items"
    )
    assert.equal(script.error, null)
    assert.equal(script.results.length, 3)
    assert.equal(script.results[2].rows.length, 2)
    assert.equal(state.asked.length, 0)

    const broken = await query(id, 'SELECT * FROM missing')
    assert.match(broken.error, /missing/)

    const data = await engine(id, 'get-table-data', {
      schema: 'main',
      table: 'items',
      limit: 1,
      page: 2
    })
    assert.equal(data.rows[0].name, 'b')
    await engine(id, 'update-table-rows', {
      schema: 'main',
      table: 'items',
      primary: 'id',
      rows: [
        { orgRow: { id: 1, name: 'a' }, cells: [{ field: 'name', type: 'VARCHAR', content: 'z' }] }
      ]
    })
    assert.ok(
      JSON.stringify((await query(id, 'SELECT name FROM items WHERE id=1')).results[0].rows).includes(
        'z'
      )
    )
    assert.match(await engine(id, 'get-table-ddl', { schema: 'main', table: 'items' }), /CREATE TABLE/)

    state.answer = false
    await assert.rejects(query(id, 'DELETE FROM items'), /Cancelled/)
    await assert.rejects(engine(id, 'drop-table', { schema: 'main', table: 'items' }), /Cancelled/)
    assert.equal(state.asked.length, 2)
    assert.equal((await query(id, 'SELECT * FROM items')).results[0].rows.length, 2)
    assert.ok((await dispatch('log', { id })).some((row) => /SELECT/.test(row.text)))

    await dispatch('disconnect', { id })
    assert.equal((await dispatch('list'))[0].state, 'closed')
    assert.equal((await query(id, 'SELECT * FROM items')).results[0].rows.length, 2)
  })

test('Production asks before a write and a read-only connection refuses it', async (t) => {
  const { dispatch, engine, query, state } = fixture(t)
  const { id } = await dispatch('add', {
    name: 'Live',
    engine: 'sqlite',
    scratch: true,
    environment: 'production'
  })
  await query(id, 'CREATE TABLE items(id INTEGER PRIMARY KEY)')
  assert.match(state.asked[0].title, /production/)
  await query(id, 'SELECT * FROM items')
  assert.equal(state.asked.length, 1)
  await dispatch('edit', { id, readonly: true })
  assert.equal((await dispatch('list'))[0].state, 'closed')
  await assert.rejects(engine(id, 'truncate-table', { schema: 'main', table: 'items' }), /read-only/)
  assert.ok((await query(id, 'INSERT INTO items VALUES (1)')).error)
  await assert.rejects(
    dispatch('run', { id, sql: 'INSERT INTO items VALUES (1)', write: true }),
    /read-only/
  )
})

test('The page reaches only files that a dialog returned and only known actions', async (t) => {
  const { root, dispatch, engine, query, state } = fixture(t)
  const { id } = await dispatch('add', { name: 'Local', engine: 'sqlite', scratch: true })
  await query(
    id,
    "CREATE TABLE items(id INTEGER PRIMARY KEY, body BLOB); INSERT INTO items VALUES (1, x'00')"
  )
  const file = join(root, 'rows.csv')
  const rows = {
    source: { type: 'table', schema: 'main', table: 'items' },
    file,
    overwrite: false,
    tabUid: 'export',
    format: 'csv',
    table: 'items'
  }
  await assert.rejects(engine(id, 'export-rows', rows), /Browse/)
  await assert.rejects(engine(id, 'connect', {}), /Unknown/)
  await assert.rejects(engine(id, 'attach-database', { name: 'x', connection: {} }), /file/)
  const secret = join(root, 'private.txt')
  writeFileSync(secret, 'private')
  const load = () =>
    engine(id, 'update-table-rows', {
      schema: 'main',
      table: 'items',
      primary: 'id',
      rows: [{ orgRow: { id: 1 }, cells: [{ field: 'body', type: 'BLOB', content: secret }] }]
    })
  await assert.rejects(load(), /Browse/)
  state.picked = secret
  await dispatch('browse', { title: 'Load' })
  await load()
  state.picked = file
  await dispatch('browse', { save: true, title: 'Export rows' })
  assert.equal(await engine(id, 'export-rows', rows), 1)
  assert.ok(existsSync(file) && readFileSync(file, 'utf8').includes('id'))
})

test('Chats keep to the engines of the isolated runner', async (t) => {
  const { dispatch } = fixture(t)
  const { id } = await dispatch('add', {
    name: 'Duck',
    engine: 'duckdb',
    scratch: true,
    agentRead: true
  })
  await assert.rejects(dispatch('read', { id, sql: 'SELECT 1' }), /Chats cannot use/)
  const maria = await dispatch('add', {
    name: 'Maria',
    engine: 'mariadb',
    host: 'localhost',
    port: 3306,
    user: 'mock'
  })
  assert.equal(maria.ssl, true)
  assert.equal(maria.database, '')
})
