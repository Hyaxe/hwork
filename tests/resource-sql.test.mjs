import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileRead, classify } from '../electron/databases/query.cjs'
for (const engine of ['postgres', 'mysql', 'mssql', 'sqlite']) {
  test(engine + ' statement boundaries and classification', () => {
    const read = (sql) => compileRead(sql, engine, { city: 'Portland' })
    assert.equal(
      read(
        "/* report */ WITH t AS (SELECT id FROM orders) SELECT upper(c.name), (SELECT count(*) FROM t) FROM customers c JOIN t ON c.id=t.id WHERE c.city=:city AND c.name <> 'a;b'; -- done"
      ).values[0],
      'Portland'
    )
    for (const sql of [
      'SHOW TABLES',
      'EXPLAIN SELECT count(*) FROM events',
      "SELECT 'DELETE' AS label",
      'select 2+2'
    ])
      assert.ok(read(sql).read)
    for (const sql of [
      'WITH x AS (DELETE FROM orders RETURNING id) SELECT * FROM x',
      'SELECT 1 INTO copy',
      'SELECT 1; DROP TABLE orders',
      'EXPLAIN ANALYZE DELETE FROM events',
      'SELECT 1 /* unclosed',
      'SELECT 1 /*! DELETE FROM events */'
    ])
      assert.throws(() => read(sql), sql)
    assert.ok(classify("UPDATE orders SET name='where' /* WHERE */", engine).destructive)
    assert.ok(classify('DELETE FROM orders WHERE id=1', engine).destructive === false)
    assert.ok(classify('DELETE FROM orders WHERE id IN (SELECT 1)', engine).destructive === false)
    assert.ok(
      classify('UPDATE orders SET name=(SELECT name FROM customers WHERE id=1)', engine).destructive
    )
  })
}
test('Dialect-specific quoting and batch boundaries', () => {
  assert.ok(compileRead("SELECT replace('A','A','B')", 'sqlite').read)
  assert.ok(compileRead('SHOW CREATE TABLE orders', 'mysql').read)
  assert.ok(
    classify(
      'WITH deleted AS (DELETE FROM orders RETURNING *) SELECT * FROM deleted WHERE id=1',
      'postgres'
    ).destructive
  )
  assert.throws(() => compileRead('SELECT 1 SELECT 2', 'mssql'))
  assert.throws(() => compileRead('SELECT 1 EXEC sp_help', 'mssql'))
  assert.throws(() => compileRead('SELECT 1 COMMIT TRANSACTION', 'mssql'))
  assert.throws(() => compileRead('SELECT 1 INTO OUTFILE x', 'mysql'))
  assert.ok(compileRead('SELECT $$a;b$$::text', 'postgres').read)
  assert.ok(compileRead('SELECT [a;b] FROM [x]', 'mssql').read)
  assert.throws(() => compileRead('SELECT 1 --x; DELETE FROM t', 'mysql'))
})
