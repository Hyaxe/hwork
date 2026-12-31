import test from 'node:test'
import assert from 'node:assert/strict'
import { approval } from '../src/lib/chat/approval.ts'

test('approvals read as commands and never hide a parameter', () => {
  const input = { command: 'a\nb', description: 'Write it', dangerouslyDisableSandbox: true }
  assert.deepEqual(approval({ detail: JSON.stringify(input), command: 'a\nb' }), {
    detail: 'Write it',
    command: 'a\nb',
    rest: 'dangerouslyDisableSandbox: true'
  })
  assert.equal(approval({ detail: JSON.stringify(input) }).command, 'a\nb')
  assert.match(approval({ detail: '{"command":"x"}', command: 'y' }).rest, /command: x/)
  assert.deepEqual(approval({ detail: 'Plain words' }), {
    detail: 'Plain words',
    command: '',
    rest: ''
  })
  assert.equal(approval({ detail: '{"cut' }).rest, '{"cut')
  const edit = { file_path: 'a.ts', old_string: 'x', new_string: 'y', replace_all: true }
  const files = [{ path: 'a.ts', change: 'update', diff: '', added: 1, removed: 1 }]
  assert.equal(approval({ detail: JSON.stringify(edit), files }).rest, 'replace_all: true')
  assert.match(approval({ detail: JSON.stringify(edit) }).rest, /old_string: x/)
})
