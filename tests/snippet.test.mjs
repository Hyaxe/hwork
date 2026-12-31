import test from 'node:test'
import assert from 'node:assert/strict'
import { compose, fences, guess, pack, summary, unpack } from '../src/lib/chat/snippet.ts'

const card = { kind: 'terminal', title: 'Terminal output from Edge', lang: 'text', text: 'one\ntwo' }

test('snippets survive the trip through a message', () => {
  const tricky = {
    kind: 'code',
    title: 'a "b".md, lines 1-3',
    lang: 'markdown',
    text: '```js\nx\n```\n\nend'
  }
  const message = compose('Look at this\n\n- and that', [card, tricky])
  const back = unpack(message)
  assert.equal(back.text, 'Look at this\n\n- and that')
  assert.deepEqual(back.snippets, [card, { ...tricky, title: "a 'b'.md, lines 1-3" }])
  assert.equal(compose(back.text, back.snippets), message)
  assert.deepEqual(unpack(compose('', [card])), { text: '', snippets: [card] })
})
test('ordinary messages are left exactly as typed', () => {
  for (const text of [
    '  hello \n',
    '```js\nx\n```',
    'attached="x" kind=code',
    '```a attached="x" kind=other\ny\n```'
  ])
    assert.deepEqual(unpack(text), { text, snippets: [] })
  assert.equal(compose(' draft ', []), ' draft ')
})
test('large and empty snippets', () => {
  assert.equal(pack({ ...card, text: ' \n' }), '')
  const long = pack({ ...card, text: 'x'.repeat(50_000) + '\nlast' })
  assert.ok(long.length < 41_000 && long.includes('last') && long.includes('earlier output left out'))
})
test('queue lines, fences and unlabelled code', () => {
  assert.equal(summary(compose('', [card])), card.title)
  assert.equal(summary(compose('Why?', [card])), 'Why?')
  assert.deepEqual(fences('a\n```ts\nlet x\n```\nb'), [
    { text: 'a' },
    { code: 'let x', lang: 'ts' },
    { text: 'b' }
  ])
  assert.equal(guess('{"a":1}'), 'json')
  assert.equal(guess('SELECT 1 FROM t'), 'sql')
  assert.equal(guess('plain words'), undefined)
})
