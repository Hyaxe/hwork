import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSeries } from '../src/lib/chat/series.ts'
test('chart input is bounded and keeps labels as text', () => {
  const data = { title: 'Volume', type: 'line', labels: ['a', 'b'], values: [-2, 0] }
  for (const type of ['line', 'area', 'bar'])
    assert.deepEqual(parseSeries(JSON.stringify({ ...data, type })), { ...data, type })
  for (const patch of [
    { type: 'html' },
    { labels: [] },
    { values: [1, null] },
    { title: {} },
    { values: [1, 2e99] },
    { labels: ['a', true] }
  ])
    assert.equal(parseSeries(JSON.stringify({ ...data, ...patch })), null)
  assert.equal(parseSeries('{'), null)
})
