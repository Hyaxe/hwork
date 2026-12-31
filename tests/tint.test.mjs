import test from 'node:test'
import assert from 'node:assert/strict'
import { Tint, marks } from '../src/lib/terminal/tint.ts'

const tones = (text) => marks(text).map((m) => m.tone + ':' + text.slice(m.from, m.to))
const plain = (text) => text.replace(/\x1b\[[\d;]*m/g, '')

test('what gets a colour', () => {
  assert.deepEqual(tones('Last login: Tue from 10.20.0.7'), ['info:Last login', 'number:10.20.0.7'])
  assert.deepEqual(tones('is not enabled.'), ['warn:not enabled'])
  assert.deepEqual(tones('see https://example.com/a.'), ['link:https://example.com/a'])
  assert.deepEqual(tones('37.0% of 80GB'), ['number:37.0%', 'number:80GB'])
  assert.deepEqual(tones('ERROR 504 timed out'), ['bad:ERROR', 'number:504', 'warn:timed out'])
  assert.deepEqual(tones('ubuntu@ip-172-31-16-134:~$ ls v2 error.log is-active'), [])
})
test('text is only ever coloured, never changed', () => {
  const tint = new Tint()
  const text = 'error 10.0.0.1 ok\r\nhttps://a.example/x done\r\n'
  const out = tint.write(text)
  assert.notEqual(out, text)
  assert.equal(plain(out), text)
  assert.equal(new Tint().write(text, false), text)
})
test('styled output, full-screen programs and split sequences stay untouched', () => {
  const same = (...parts) => {
    const tint = new Tint()
    assert.equal(parts.map((part) => tint.write(part)).join(''), parts.join(''))
  }
  same('\x1b[32merror 12 \x1b[1mfailed \r\n')
  same('\x1b[38;5;39merror \r\n')
  same('\x1b[7merror \x1b[?1049h\x1b[27merror 12 \r\n')
  same('\x1b]0;error 12 \x07')
  same('\x1b]0;error', ' 12 \x1b\\')
  same('\x1b[3', '1merror \r\n')
  // Typed one key at a time, or cut in the middle.
  same(...'error 12')
  same('err', 'or ')
  assert.notEqual(new Tint().write('\x1b[31mx\x1b[0m error \r\n'), '\x1b[31mx\x1b[0m error \r\n')
  assert.notEqual(new Tint().write('\x1b[48;5;31merror \r\n'), '\x1b[48;5;31merror \r\n')
})
