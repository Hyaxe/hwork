import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { resolve, join } from 'node:path'
import { createDatabases } from '../electron/databases/index.cjs'
import { encode, decode } from '../electron/databases/values.cjs'

const bundle = await build({
  entryPoints: ['src/lib/databases/query/data.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  alias: { common: resolve('vendor/antares/src/common') }
})
const { bindSql, conditions, unpack, script } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)

test('Parameters and script ranges respect SQL quoting and comments', () => {
  const sql = "SELECT :big, :name, ':not', :name::text; -- :comment\n SELECT $$:skip;$$"
  const { names, query } = bindSql(sql, 'pg', {
    big: '9007199254740993009999',
    name: "a'; DELETE FROM t; --"
  })
  assert.deepEqual(names, ['big', 'name'])
  assert.ok(query.includes("9007199254740993009999, 'a''; DELETE FROM t; --'"))
  const parts = script(query, 'pg')
  assert.equal(parts.length, 2)
  assert.equal(query.slice(parts[1].from, parts[1].to), parts[1].sql)
  for (const [engine, client] of [
    ['mysql', 'mysql'],
    ['mariadb', 'maria'],
    ['postgres', 'pg'],
    ['mssql', 'mssql'],
    ['firebird', 'firebird'],
    ['duckdb', 'duckdb'],
    ['sqlite', 'sqlite']
  ]) {
    const where = conditions(
      [{ column: 'id', operator: 'equals', value: "1'; DELETE FROM t; --" }],
      [{ name: 'id', type: 'integer' }],
      engine,
      client
    )
    assert.equal(script('SELECT 1 WHERE ' + where[0], client).length, 1)
  }
})

test('Nested result keys keep aliases, bytes, dates and integers', () => {
  const bytes = new Uint8Array([0, 255]),
    date = new Date('2026-10-25T09:15:09.123Z')
  const fields = ['id', 'id', 'd', 'bin'].map((name, i) => ({
    name,
    alias: name,
    tableAlias: i === 1 ? 'b' : 'a',
    type: ''
  }))
  const data = unpack({
    fields,
    rows: [{ 'a.id': 9007199254740993n, 'b.id': 2, 'a.d': date, 'a.bin': bytes }]
  })
  assert.deepEqual(data.names, ['a.id', 'b.id', 'd', 'bin'])
  assert.deepEqual(data.rows, [[9007199254740993n, 2, date, bytes]])
})

for (const engine of ['sqlite', 'duckdb'])
  test(engine + ' session grid, transactions, history and streaming', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'hwork-query-'))
    let path
    const events = []
    const db = createDatabases(join(root, 'profile'), {
      pickFile: async () => path,
      push: (e) => events.push(e),
      ui: { confirm: async () => true }
    })
    t.after(async () => {
      await db.close()
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    })
    const { id } = await db('add', { engine, scratch: true, name: 'Synthetic' })
    const ask = async (channel, args = {}) =>
      decode(await db('engine', { id, channel, args: encode(args) }))
    const tab = { schema: 'main', tabUid: 'test-query', autocommit: true }
    const raw = (query, extra) => ask('raw-query', { ...tab, query, ...extra })
    const run = async (...args) => {
      const result = await raw(...args)
      assert.equal(result.error, null)
      return result
    }
    const source = { schema: 'main', table: 'items' }
    await run(
      "CREATE TABLE items(id INTEGER PRIMARY KEY,n VARCHAR(40)); INSERT INTO items VALUES (1,'one')"
    )
    await run("UPDATE items SET n='temp' WHERE id=1", { autocommit: false })
    assert.equal(await ask('is-tab-in-transaction', tab), true)
    await ask('rollback-tab', tab)
    const read = async () => (await ask('get-table-data', { ...source, page: 1, limit: 1 })).rows[0].n
    assert.equal(await read(), 'one')
    await run("UPDATE items SET n='two' WHERE id=1", { autocommit: false })
    await ask('commit-tab', tab)
    await ask('destroy-connection-to-commit', tab)
    assert.equal(await read(), 'two')
    const changes = {
      ...source,
      primary: 'id',
      rows: [
        { orgRow: { id: 1, n: 'two' }, cells: [{ field: 'n', type: 'VARCHAR', content: 'three' }] }
      ]
    }
    assert.match((await ask('preview-table-rows-update', changes))[0], /UPDATE/i)
    await ask('update-table-rows', changes)
    assert.equal(await read(), 'three')
    await ask('insert-table-fake-rows', {
      ...source,
      fields: { id: 'INTEGER', n: 'VARCHAR' },
      row: { id: { group: 'manual', value: 2 }, n: { group: 'manual', value: 'four' } },
      repeat: 1,
      locale: 'en'
    })
    await ask('delete-table-rows', { ...source, primary: 'id', rows: [{ id: 2 }] })
    const input = "O'Reilly; DROP TABLE items; --"
    const parameter = bindSql('SELECT :text AS result', engine, { text: input })
    assert.equal(unpack((await run(parameter.query)).results[0]).rows[0][0], input)
    assert.equal(
      (
        await ask('get-table-count', {
          ...source,
          where: conditions([{ column: 'n', operator: 'equals', value: 'three' }], [], engine, engine)
        })
      ).count,
      1
    )
    const many =
      engine === 'duckdb'
        ? 'SELECT i FROM range(100000) t(i)'
        : 'WITH RECURSIVE t(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM t WHERE i<99999) SELECT i FROM t'
    const big = await run(many, { maxRows: 100000 })
    assert.equal(big.results[0].rows.length, 100000)
    assert.equal((await run(many, { maxRows: 50 })).results[0].truncated, true)
    const failed = await raw('SELECT 1; SELECT * FROM missing')
    assert.equal(failed.script.statementIndex, 2)
    assert.equal(failed.script.results.length, 1)
    assert.ok((await ask('explain-query', { ...tab, query: 'SELECT * FROM items' })).root.operation)
    for (const format of ['csv', 'tsv', 'json', 'sql', 'md', 'php', 'parquet']) {
      path = join(root, 'output.' + format)
      const file = await db('browse', { save: true, title: 'Export', name: 'output.' + format })
      const rows = await ask(format === 'parquet' ? 'export-parquet' : 'export-rows', {
        ...tab,
        source:
          format === 'csv'
            ? { type: 'table', ...source }
            : { type: 'query', query: 'SELECT * FROM items' },
        file,
        table: 'items',
        overwrite: true,
        format: format === 'tsv' ? 'csv' : format,
        csvOptions: {
          header: true,
          fieldDelimiter: format === 'tsv' ? '\t' : ',',
          linesTerminator: '\\n',
          stringDelimiter: 'double'
        }
      })
      assert.equal(rows, 1)
      assert.ok(readFileSync(file).length)
    }
    assert.ok(events.some((e) => e.event === 'database-task'))
    if (engine === 'duckdb') {
      assert.equal(
        (await ask('get-data-summary', { ...tab, source: { type: 'table', ...source } })).rows,
        1
      )
      const pending = raw('SELECT sum(sin(i)) FROM range(1000000000) t(i)')
      await new Promise((resolve) => setTimeout(resolve, 150))
      await ask('kill-tab-query', tab)
      assert.match((await pending).error, /interrupt|cancel/i)
    }
    await run('SELECT 123', { historySql: 'SELECT :value' })
    assert.ok((await db('library', { id })).some((e) => e.sql === 'SELECT :value'))
    await db('edit', { id, history: false })
    await run('SELECT 456')
    assert.ok(!(await db('library', { id })).some((e) => e.sql === 'SELECT 456'))
  })
