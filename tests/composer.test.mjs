import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldSend, suggestionAt, insertSuggestion } from '../src/lib/chat/composer.ts'

const enter = { key: 'Enter', ctrlKey: false, metaKey: false }
test('single-line prompts and intentional newlines', () => {
  assert.ok(shouldSend(enter, 'hello'))
  for (const flag of ['shiftKey', 'altKey', 'isComposing', 'repeat'])
    assert.equal(shouldSend({ ...enter, [flag]: true }, 'hello'), false)
  assert.equal(shouldSend({ ...enter, keyCode: 229 }, 'hello'), false)
  assert.equal(shouldSend(enter, '  '), false)
})
test('multiline mode accepts either platform modifier', () => {
  const text = 'review\nthis'
  assert.equal(shouldSend(enter, text, 'mod-enter-multiline'), false)
  for (const flag of ['metaKey', 'ctrlKey'])
    assert.ok(shouldSend({ ...enter, [flag]: true }, text, 'mod-enter-multiline'))
})

test('completion edits only the active token and ignores code paths and emails', () => {
  assert.equal(suggestionAt('a@b', 3), undefined)
  assert.equal(suggestionAt('see /path', 9), undefined)
  const t = 'read @ma and explain'
  const r = suggestionAt(t, 8)
  assert.equal(r.query, 'ma')
  assert.deepEqual(insertSuggestion(t, r, '@main.ts'), {
    value: 'read @main.ts and explain',
    cursor: 13
  })
  assert.equal(suggestionAt('/model', 6).kind, '/')
  assert.equal(suggestionAt('ask @', 5).query, '')
})
