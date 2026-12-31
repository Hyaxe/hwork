import test from 'node:test'
import assert from 'node:assert/strict'
import {
  actionIds,
  assign,
  chordOf,
  keysFor,
  matchShortcut,
  readBindings,
  refusal
} from '../src/lib/settings/shortcuts.ts'

const key = { ctrlKey: true, key: 'k' }

test('every action answers to its default key', () => {
  for (const action of actionIds)
    for (const chord of keysFor(action, {})) {
      const event = {
        ctrlKey: chord.includes('Ctrl+'),
        shiftKey: chord.includes('Shift+'),
        altKey: chord.includes('Alt+'),
        key: chord.split('+').at(-1)
      }
      assert.equal(matchShortcut(event, {}), action)
      assert.equal(refusal(chord), '')
    }
})

test('repeats, IME input, AltGr, extra modifiers and consumed events are ignored', () => {
  for (const change of [
    { repeat: true },
    { isComposing: true },
    { getModifierState: () => true },
    { altKey: true },
    { ctrlKey: false },
    { defaultPrevented: true },
    { shiftKey: true }
  ])
    assert.equal(matchShortcut({ ...key, ...change }, {}), undefined)
})

test('assigning a used key takes it from its owner', () => {
  const next = assign('files', 'Ctrl+K', {})
  assert.equal(matchShortcut(key, next), 'files')
  assert.deepEqual(keysFor('palette', next), ['Ctrl+Shift+P'])
})

test('stored bindings keep only known actions and allowed keys', () => {
  assert.deepEqual(readBindings('bad'), {})
  assert.deepEqual(
    readBindings({ files: ['Ctrl+9'], unknown: ['Ctrl+4'], threads: ['Ctrl+W'], servers: 'Ctrl+5' }),
    { files: ['Ctrl+9'] }
  )
  for (const chord of ['Ctrl+C', 'Ctrl+S', 'Ctrl+W', 'Ctrl+R']) assert.notEqual(refusal(chord), '')
})

test('digits come from the physical key', () => {
  assert.equal(chordOf({ ctrlKey: true, shiftKey: true, key: '!', code: 'Digit1' }), 'Ctrl+Shift+1')
})

test('no two actions share a default key', () => {
  const chords = actionIds.flatMap((action) => keysFor(action, {}))
  assert.equal(new Set(chords).size, chords.length)
})
