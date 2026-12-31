import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  splitSchemas,
  parseConnection,
  sslDefault,
  groups,
  favoriteKey,
  drop,
  size
} from '../src/lib/databases/explorer/model.ts'

test('SSL follows the host until overridden', () => {
  for (const host of ['localhost', 'LOCALHOST ', '127.0.0.1', '::1'])
    assert.equal(sslDefault(host), false)
  for (const host of ['localhost.test', '10.0.0.1', 'db.example', '127.0.0.2'])
    assert.equal(sslDefault(host), true)
})
test('URLs keep only public fields and preserve engine identity', () => {
  assert.deepEqual(
    parseConnection('mariadb://report%40demo:discard@db.example:3307/sales%20team?password=discard'),
    { engine: 'mariadb', user: 'report@demo', host: 'db.example', port: 3307, database: 'sales team' }
  )
  assert.equal(parseConnection('postgresql://[::1]/db').host, '::1')
  assert.equal(parseConnection('sqlserver://localhost/demo').engine, 'mssql')
  assert.throws(() => parseConnection('other://user:discard@localhost'))
  assert.throws(() => parseConnection('postgres://user:discard@host:invalid'), {
    message: 'Invalid connection URL.'
  })
})
test('large groups keep favorite tables first and leave metadata in place', () => {
  const tables = Array.from({ length: 10000 }, (_, i) => ({ type: 'table', name: 'sales_' + i }))
  const row = {
    name: 'main',
    tables: [
      ...tables,
      { type: 'view', name: 'sales_view' },
      { type: 'materializedView', name: 'sales_snapshot' }
    ],
    triggerFunctions: [{ name: 'audit' }],
    procedures: [{ name: 'save' }]
  }
  const can = { tables: true, views: true, triggerFunctions: true, routines: true, triggers: true }
  const favorites = new Set([favoriteKey('main', 'sales_9999'), favoriteKey('other', 'sales_27')])
  const list = groups(row, can, favorites)
  assert.deepEqual(
    list.map((g) => g.type),
    ['table', 'view', 'triggerFunction', 'routine']
  )
  assert.equal(list[0].items[0], tables[9999])
  assert.equal(list[0].items[1], row.tables[0])
  assert.deepEqual(groups(row, can, favorites, ['sales', '9999'])[0].items, [tables[9999]])
  assert.equal(groups(row, { materializedViews: true }, favorites)[0].items[0].name, 'sales_snapshot')
  assert.notEqual(favoriteKey('a.b', 'c'), favoriteKey('a', 'b.c'))
})
test('engine drop channels use their corresponding argument names', () => {
  for (const [type, channel, key] of [
    ['table', 'table', 'table'],
    ['view', 'view', 'view'],
    ['materializedView', 'materialized-view', 'view'],
    ['trigger', 'trigger', 'trigger'],
    ['triggerFunction', 'function', 'func'],
    ['function', 'function', 'func'],
    ['routine', 'routine', 'routine'],
    ['sequence', 'sequence', 'sequence'],
    ['scheduler', 'scheduler', 'scheduler'],
    ['userType', 'user-type', 'userType']
  ]) {
    assert.deepEqual(drop(type, 'main', 'example'), {
      channel: 'drop-' + channel,
      args: { schema: 'main', [key]: 'example' }
    })
  }
  assert.equal(size(0), '0 B')
  assert.equal(size(1536), '1.5 KB')
})

test('one user schema can be inlined without hiding system catalogs', () => {
  const rows = [{ name: 'pg_catalog' }, { name: 'information_schema' }, { name: 'public' }]
  const { regular, system } = splitSchemas(rows, { sqlDialect: 'postgresql' })
  assert.deepEqual(regular, [rows[2]])
  assert.deepEqual(system, rows.slice(0, 2))
  assert.deepEqual(splitSchemas(rows, { sqlDialect: 'sqlite' }).regular, rows)
})
