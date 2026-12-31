import { test } from 'node:test'
import assert from 'node:assert/strict'
import { redactor } from '../electron/providers/redact.cjs'

function collect(secrets) {
  const events = []
  return { events, push: redactor(secrets, (event) => events.push(event)) }
}
const text = (events, item) =>
  events
    .filter((e) => e.event === 'delta' && e.item === item)
    .map((e) => e.text)
    .join('')

test('a secret split at any point never leaves the runtime', () => {
  const secret = 'sk-synthetic-123'
  for (let cut = 1; cut < secret.length; cut++) {
    const { events, push } = collect([secret])
    push({ event: 'delta', item: 'a', text: 'key ' + secret.slice(0, cut) })
    push({ event: 'delta', item: 'b', text: 'other item' })
    push({ event: 'delta', item: 'a', text: secret.slice(cut) + ' end' })
    push({ event: 'complete', step: 'Done' })
    assert.equal(text(events, 'a'), 'key [redacted] end')
    assert.equal(text(events, 'b'), 'other item')
  }
})
test('text that only looks like a secret is released before the item update', () => {
  const { events, push } = collect(['sk-synthetic-123'])
  push({ event: 'delta', item: 'a', text: 'task' })
  push({ event: 'delta', item: 'a', text: ' sk-syn' })
  push({ event: 'item', item: { id: 'a', text: 'uses sk-synthetic-123' } })
  assert.equal(text(events, 'a'), 'task sk-syn')
  assert.equal(events.at(-1).item.text, 'uses [redacted]')
  push({ event: 'delta', item: 'c', text: 'tail s' })
  push({ event: 'complete', step: 'Done' })
  assert.equal(text(events, 'c'), 'tail s')
  assert.equal(events.at(-1).event, 'complete')
})
