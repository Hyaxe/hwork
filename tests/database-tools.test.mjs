import test from 'node:test'
import { accountPayload } from '../src/lib/databases/tools/accounts.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { buildSync } from 'esbuild'
import { createDatabases } from '../electron/databases/index.cjs'
import { decode, encode } from '../electron/databases/values.cjs'

const bundle = buildSync({
  stdin: {
    contents: `export * from 'common/libs/schemaDiff/compareSchemas'
export * from 'common/libs/schemaDiff/migrationItems'`,
    resolveDir: process.cwd()
  },
  alias: { common: resolve('vendor/antares/src/common') },
  bundle: true,
  write: false,
  format: 'esm'
})
const {
  compareSchemas,
  DEFAULT_DIFF_OPTIONS: options,
  migrationItems,
  defaultSelection
} = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const schema = 'main',
  table = 'people'
test('Account writes preserve privileges, normalize limits and omit read-only attributes', () => {
  const user = {
    name: ' helper ',
    roles: ['reader'],
    globalPrivileges: [],
    privileges: { schema: { main: ['SELECT'] } },
    attributes: { plugin: 'system', limit: '50', expires: '' }
  }
  const fields = [
    { name: 'plugin', readonly: true },
    { name: 'limit', type: 'number', min: 0 }
  ]
  assert.deepEqual(accountPayload(user, fields), {
    ...user,
    name: 'helper',
    attributes: { limit: 50, expires: null }
  })
  user.attributes.limit = '-1'
  assert.throws(() => accountPayload(user, fields), /limit/)
})
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-tools-'))
  let picked
  const db = createDatabases(join(root, 'profile'), {
    pickFile: async () => picked,
    ui: { confirm: async () => true }
  })
  t.after(async () => {
    await db.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 })
  })
  const add = async (engine) => (await db('add', { name: randomUUID(), engine, scratch: true })).id
  const pick = async (name, data) => {
    picked = join(root, name)
    if (data) writeFileSync(picked, data)
    return db('browse', { save: !data, title: 'Tools' })
  }
  const ask = async (id, channel, args = {}) =>
    decode(await db('engine', { id, channel, args: encode({ schema, taskId: randomUUID(), ...args }) }))
  const sql = async (id, query) => {
    const result = await ask(id, 'raw-query', { query, tabUid: 'test', autocommit: true })
    assert.equal(result.error, null)
    return result.results.at(-1)?.rows
  }
  return { add, pick, ask, sql }
}
const tables = [{ table, includeContent: true, includeStructure: true }]
const seed = "CREATE TABLE people(name VARCHAR); INSERT INTO people VALUES ('Ada')"
for (const type of ['sqlite', 'duckdb']) {
  test(type + ' compressed SQL round trip and overwrite guard', async (t) => {
    const { add, pick, ask, sql } = setup(t),
      id = await add(type),
      other = await add(type)
    await sql(id, seed)
    const outputFormat = type === 'sqlite' ? 'sql.gz' : 'sql.zip'
    const file = await pick('sample.' + outputFormat)
    const args = {
      type,
      outputFormat,
      outputFile: file,
      tables: [{ ...tables[0], includeDropStatement: true }],
      includes: {},
      sqlInsertAfter: 2,
      sqlInsertDivider: 'rows',
      overwrite: false
    }
    await ask(id, 'export', args)
    assert.equal((await ask(id, 'export', args)).cancelled, true)
    const meta = await ask(other, 'read-script-schemas', { file, type })
    await ask(other, 'import-sql', {
      file,
      type,
      destination: 'file',
      entry: meta.entries?.[0],
      writtenSchemas: [schema],
      skipSchemas: []
    })
    assert.equal(Object.values((await sql(other, 'select * from people'))[0])[0], 'Ada')
  })
  test(type + ' CSV mapping, new table and fake rows', async (t) => {
    const { add, pick, ask, sql } = setup(t),
      id = await add(type)
    await sql(id, seed)
    const file = { file: await pick('names.csv', 'person\nLin\nMo\n') }
    const preview = await ask(id, 'preview-import-file', file)
    assert.equal(preview.columns[0].name, 'person')
    await ask(id, 'measure-import-file', file)
    file.options = preview.options
    const base = { table, locale: 'en', fields: { name: 'VARCHAR' } }
    await ask(id, 'import-table-file', {
      ...base,
      file,
      row: { name: { group: 'file', params: { column: 'person' } } }
    })
    assert.equal((await sql(id, 'select * from people')).length, 3)
    await ask(id, 'create-table-from-import', {
      table: 'other',
      file,
      locale: 'en',
      columns: [{ name: 'renamed', fileColumn: 'person', type: 'VARCHAR' }]
    })
    assert.equal((await sql(id, 'select renamed from other')).length, 2)
    const generated = { ...base, row: { name: { group: 'name', method: 'firstName', params: {} } } }
    assert.equal((await ask(id, 'generate-table-fake-rows', generated)).length, 3)
    await ask(id, 'insert-table-fake-rows', { ...generated, repeat: 4 })
    assert.equal((await sql(id, 'select * from people')).length, 7)
    await ask(id, 'insert-table-fake-rows', {
      ...base,
      repeat: 2,
      row: { name: { group: 'manual', value: 'Fixed' } }
    })
    assert.equal((await sql(id, "select * from people where name = 'Fixed'")).length, 2)
  })
  test(type + ' schema migration runs on destination', async (t) => {
    const { add, ask, sql } = setup(t),
      id = await add(type),
      targetUid = await add(type)
    await sql(id, seed)
    const read = () => ask(id, 'compare-schemas', { targetUid, targetSchema: schema })
    const snapshots = await read()
    const items = migrationItems(compareSchemas(snapshots.source, snapshots.target, options))
    const base = { targetUid, snapshots, options, renames: [] }
    assert.ok((await ask(id, 'check-rows', base)).checks)
    const result = await ask(id, 'write-migration', {
      ...base,
      labels: { source: 'A', target: 'B' },
      choices: { renames: [], fills: {}, selected: [...defaultSelection(items)] }
    })
    assert.match(result.script, /create table/i)
    await sql(targetUid, result.script)
    const after = await read()
    assert.equal(migrationItems(compareSchemas(after.source, after.target, options)).length, 0)
  })
}
test('SQLite to DuckDB conversion and conflict', async (t) => {
  const { add, ask, sql } = setup(t),
    id = await add('sqlite'),
    targetUid = await add('duckdb')
  await sql(id, seed)
  const args = { targetUid, targetSchema: schema, tables }
  const { facts } = await ask(id, 'preview-copy', args)
  const copy = () => ask(id, 'copy-schema', { ...args, facts, choices: {}, includes: {} })
  await copy()
  assert.equal(Object.values((await sql(targetUid, 'select * from people'))[0])[0], 'Ada')
  assert.equal((await copy()).conflicts[0].name, table)
  const tasks = await ask(id, 'get-tasks')
  assert.ok(tasks.some((task) => task.kind === 'copy' && task.status === 'completed'))
  await ask(id, 'clear-tasks')
  assert.deepEqual(await ask(id, 'get-tasks'), [])
})

test('Copy to a new DuckDB file and export converted SQL', async (t) => {
  const { add, ask, sql, pick } = setup(t)
  const id = await add('sqlite')
  await sql(id, seed)
  const client = 'duckdb'
  const { facts } = await ask(id, 'preview-copy', { tables, targetClient: client })
  const databasePath = await pick('converted.duckdb')
  const result = await ask(id, 'copy-schema', {
    tables,
    facts,
    choices: {},
    includes: {},
    targetUid: randomUUID(),
    targetSchema: '',
    newFile: { client, databasePath }
  })
  assert.ok(!result?.cancelled && statSync(databasePath).size > 0)
  const outputFile = await pick('converted.sql')
  await ask(id, 'export', {
    type: 'sqlite',
    tables,
    includes: {},
    outputFile,
    outputFormat: 'sql',
    sqlInsertAfter: 100,
    sqlInsertDivider: 'rows',
    convertTo: { client, facts, choices: {} }
  })
  const other = await add(client)
  await ask(other, 'import-sql', {
    type: client,
    file: outputFile,
    destination: 'file',
    writtenSchemas: [schema]
  })
  assert.equal(Object.values((await sql(other, 'select * from people'))[0])[0], 'Ada')
})
