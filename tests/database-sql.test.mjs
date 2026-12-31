import test from 'node:test'
import assert from 'node:assert/strict'
import { browse, count, tableName } from '../src/lib/databases/sql.ts'

const table = (schema) => ({
  name: 'orders',
  schema,
  kind: 'table',
  rows: 1,
  indexes: [],
  foreignKeys: [],
  columns: [{ name: 'id', type: 'integer', primary: true }]
})
test('browsing names the schema that saving uses', () => {
  for (const [engine, schema, from] of [
    ['postgres', 'public', 'public.orders'],
    ['postgres', 'main', 'main.orders'],
    ['mssql', 'dbo', 'dbo.orders'],
    ['mysql', '', 'orders'],
    ['sqlite', '', 'orders']
  ]) {
    const options = { table: table(schema), engine, filters: [], sort: null }
    assert.match(browse(options).sql, new RegExp('FROM ' + from.replace('.', '\\.') + '\\b'))
    assert.match(count(options).sql, new RegExp('FROM ' + from.replace('.', '\\.') + '$'))
  }
  assert.equal(tableName(table('public'), 'postgres'), 'orders')
})
