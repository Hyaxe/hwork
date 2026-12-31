import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { createDatabases } from '../electron/databases/index.cjs'
import { decode, encode } from '../electron/databases/values.cjs'

// The shared Antares modules use the same "common" imports as the renderer.
const bundle = await build({
  stdin: {
    contents: `
 export * from './src/lib/databases/objects/table'
 export * from './src/lib/databases/objects/objects'
 export * from './src/lib/databases/objects/columnDefault'
 export * from 'common/customizations/resolve'
 export * from 'common/libs/routineCalls'`,
    resolveDir: process.cwd()
  },
  alias: { common: resolve('vendor/antares/src/common') },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node'
})
const {
  column,
  readDesign,
  alter,
  rename,
  remove,
  initial,
  readRequest,
  writeRequest,
  resolveCustomizations,
  buildRoutineArguments,
  buildFunctionCall,
  draftFromField,
  applyDraft
} = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
)
const schema = 'main'
const field = (name) => column(schema, name, 'INTEGER')
const design = (name) => ({
  schema,
  options: { name },
  fields: [],
  indexes: [],
  checks: [],
  foreigns: []
})
test('Column changes preserve identity, generation and minimum moves', () => {
  const before = design('t')
  before.fields = ['a', 'b', 'c', 'd'].map(field)
  before.fields[0].generated = 'b * 2'
  before.fields[0].generatedStorage = 'STORED'
  const after = structuredClone(before)
  const [a, b, c] = after.fields
  a.name = 'value'
  delete a.generated
  delete a.generatedStorage
  after.fields = [c, a, field('new'), b]
  const result = alter(before, after)
  assert.deepEqual(
    result.changes.map((f) => [f.orgName, f.after]),
    [
      ['c', false],
      ['a', undefined]
    ]
  )
  assert.equal(result.changes[1].orgGenerated, 'b * 2')
  assert.equal(result.changes[1].orgGeneratedStorage, 'STORED')
  assert.equal(result.additions[0].after, 'value')
  assert.equal(result.deletions[0].name, 'd')
  assert.deepEqual(result.options, {})
})
test('Renaming and deleting a column updates composite keys', () => {
  const before = design('items')
  before.fields = ['a', 'b'].map(field)
  before.foreigns = before.fields.map((f) => ({
    _antares_id: f.name,
    field: f.name,
    constraintName: 'fk',
    refField: f.name,
    refTable: 'parent',
    refSchema: schema,
    onUpdate: 'NO ACTION',
    onDelete: 'NO ACTION'
  }))
  before.indexes = [
    { _antares_id: 'i', name: 'pair', type: 'INDEX', fields: ['a', 'b'], where: 'b > 0' }
  ]
  const after = structuredClone(before)
  rename(after, after.fields[0], 'new_a')
  after.foreigns[1].onUpdate = 'CASCADE'
  const result = alter(before, after)
  assert.deepEqual(
    result.foreignChanges.changes.map((k) => k.onUpdate),
    ['CASCADE', 'CASCADE']
  )
  assert.deepEqual(result.indexChanges.changes[0].fields, ['new_a', 'b'])
  assert.equal(result.indexChanges.changes[0].oldWhere, 'b > 0')
  remove(after, after.fields[0])
  assert.deepEqual(after.foreigns, [])
  assert.deepEqual(after.indexes[0].fields, ['b'])
})
test('Defaults distinguish literals, expressions, generated columns and no default', () => {
  const f = field('a')
  const draft = draftFromField(f, ['STORED'])
  const patch = (type) =>
    applyDraft(
      f,
      { ...draft, type, custom: "O'Neil", expression: 'now()', generated: 'x * 2' },
      'string'
    )
  assert.equal(patch('custom').default, "'O''Neil'")
  assert.equal(patch('expression').default, 'now()')
  assert.equal(patch('noval').default, null)
  assert.equal(patch('null').default, 'NULL')
  assert.equal(patch('generated').generatedStorage, 'STORED')
})
test('Object channel names and payload nesting', () => {
  for (const [kind, key] of Object.entries({
    view: 'view',
    materializedView: 'view',
    trigger: 'trigger',
    triggerFunction: 'func',
    routine: 'routine',
    function: 'func',
    scheduler: 'scheduler',
    sequence: 'sequence',
    userType: 'type'
  })) {
    const original = initial(kind, schema, resolveCustomizations('pg'))
    const current = { ...original, name: 'object' }
    const create = writeRequest(kind, current, original)
    assert.equal((create.args[kind] ?? create.args).name, 'object')
    const update = writeRequest(kind, { ...current, name: 'renamed' }, current)
    assert.equal(update.args[key].name, 'renamed')
    assert.equal(update.args.original?.name ?? update.args[key].oldName, 'object')
  }
  assert.deepEqual(readRequest('triggerFunction', schema, 'f'), {
    channel: 'get-function-informations',
    args: { schema, func: 'f' }
  })
  assert.equal(readRequest('trigger', schema, 'audit', 'items').args.trigger, 'items.audit')
})
for (const engine of ['sqlite', 'duckdb'])
  test(engine + ' designer and object round trips', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'hwork-objects-'))
    const dispatch = createDatabases(join(root, 'profile'), { ui: { confirm: async () => true } })
    t.after(async () => {
      await dispatch.close()
      rmSync(root, { recursive: true, force: true, maxRetries: 10 })
    })
    const { id } = await dispatch('add', { name: 'Local', engine, scratch: true })
    await dispatch('connect', { id })
    const ask = async (channel, args = {}) =>
      decode(await dispatch('engine', { id, channel, args: encode(args) }))
    const can = resolveCustomizations(engine)
    const load = (name) => readDesign({ ask, can }, schema, name)
    const parent = design('parent')
    parent.fields = [field('id')]
    parent.indexes = [{ name: 'PRIMARY', type: 'PRIMARY', fields: ['id'] }]
    await ask('create-table', parent)
    const child = design('child')
    child.fields = [field('id'), field('value')]
    await ask('create-table', child)
    let before = await load('child')
    const next = structuredClone(before)
    next.fields.push(field('parent_id'))
    rename(next, next.fields[1], 'amount')
    next.indexes.push({
      _antares_id: 'idx',
      name: 'by_amount',
      fields: ['amount'],
      type: 'INDEX',
      ...(can.partialIndexes ? { where: 'amount > 0' } : {})
    })
    next.foreigns.push({
      _antares_id: 'fk',
      constraintName: 'child_parent',
      table: 'child',
      refSchema: schema,
      refTable: 'parent',
      field: 'parent_id',
      refField: 'id',
      onDelete: 'NO ACTION',
      onUpdate: 'NO ACTION'
    })
    if (can.tableCheck)
      next.checks.push({ _antares_id: 'chk', name: 'positive', clause: 'amount >= 0' })
    await ask('alter-table', alter(before, next))
    before = await load('child')
    assert.deepEqual(
      before.fields.map((f) => f.name),
      ['id', 'amount', 'parent_id']
    )
    assert.equal(before.foreigns[0].refTable, 'parent')
    assert.equal(before.indexes.find((i) => i.name === 'by_amount').fields[0], 'amount')
    if (can.tableCheck) assert.equal(before.checks.length, 1)
    const after = structuredClone(before)
    after.indexes = []
    after.foreigns = []
    remove(after, after.fields[2])
    await ask('alter-table', alter(before, after))
    const saved = await load('child')
    assert.equal(saved.foreigns.length, 0)
    assert.equal(saved.indexes.length, 0)
    assert.match(await ask('get-table-ddl', { schema, table: 'child' }), /CREATE TABLE/i)
    const request = ({ channel, args }) => ask(channel, args)
    async function roundTrip(kind, name, values, edits) {
      const empty = initial(kind, schema, can, 'child')
      await request(writeRequest(kind, { ...empty, name, ...values }, empty))
      const read = async () => ({ ...(await request(readRequest(kind, schema, name))), schema })
      const original = await read()
      assert.equal(original.name, name)
      await request(writeRequest(kind, { ...original, ...edits }, original))
      const changed = await read()
      assert.equal(changed.name, name)
      return changed
    }
    const view = await roundTrip(
      'view',
      'totals',
      { sql: 'SELECT id FROM child' },
      { sql: 'SELECT amount FROM child' }
    )
    assert.match(view.sql, /amount/)
    if (engine === 'sqlite') {
      const trigger = await roundTrip(
        'trigger',
        'log_insert',
        { sql: 'BEGIN SELECT 1; END' },
        { sql: 'BEGIN SELECT 2; END' }
      )
      assert.match(trigger.sql, /SELECT 2/i)
    } else {
      const sequence = await roundTrip('sequence', 'serials', { increment: '2' }, { increment: '3' })
      assert.equal(sequence.increment, '3')
      const macro = await roundTrip(
        'function',
        'times_n',
        { sql: '(a) AS a * 2' },
        { sql: '(a) AS a * 3' }
      )
      const args = buildRoutineArguments(engine, macro.parameters, ['4'])
      const query = buildFunctionCall(engine, macro.name, args, schema)
      const result = await ask('raw-query', { schema, query, tabUid: 'test', autocommit: true })
      assert.equal(result.error, null)
      assert.equal(Number(Object.values(result.results[0].rows[0])[0]), 12)
    }
  })
