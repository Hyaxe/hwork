import test from 'node:test'
import assert from 'node:assert/strict'
import { outdated } from '../src/lib/chat/work.ts'

let clock = 0
const at = (item, status = 'done') => ({
  id: String(clock),
  status,
  started: ++clock,
  finished: ++clock,
  ...item
})
const edit = (path = 'src/a.ts', status) => at({ kind: 'edit', files: [{ path }] }, status)
const run = (command, status) => at({ kind: 'command', command }, status)
const look = (status, input = { url: 'http://localhost:1/' }) =>
  at({ kind: 'tool', name: 'capture_page', input }, status)

test('only a check or picture older than the last edit is named', () => {
  assert.deepEqual(outdated([look(), edit()]), ['the picture of http://localhost:1/'])
  assert.deepEqual(outdated([edit(), look()]), [])
  assert.deepEqual(outdated([run('npm test'), edit()]), ['npm test'])
  assert.deepEqual(outdated([run('npm test', 'failed'), edit()]), ['npm test'])
  assert.deepEqual(outdated([run('npm test', 'failed'), edit(), run('npm test 2>&1 | tail -5')]), [])
  assert.deepEqual(outdated([look(), look()]), [])
  // Input arrives as JSON text once a turn is stored.
  assert.deepEqual(outdated([look('done', '{"url":"http://localhost:2/"}'), edit()]), [
    'the picture of http://localhost:2/'
  ])
})

test('what proves nothing or changes nothing is left out', () => {
  assert.deepEqual(outdated([run('npm test', 'declined'), look('failed'), edit()]), [])
  assert.deepEqual(outdated([run('npm test'), edit('src/a.ts', 'failed')]), [])
  assert.deepEqual(outdated([run('npm test'), edit('docs/guide.md')]), [])
  assert.deepEqual(outdated([run('pytest'), edit('requirements.txt')]), ['pytest'])
  for (const command of ['git status', 'cat tests/a.test.js', 'git checkout main', 'ls build'])
    assert.deepEqual(outdated([run(command), edit()]), [], command)
})

test('a check that began before an edit ended is not taken as newer', () => {
  const long = { ...run('npm test'), started: 10, finished: 90 }
  assert.deepEqual(outdated([long, { ...edit(), started: 20, finished: 30 }]), ['npm test'])
})

test('checks are found inside the wrappers of each CLI', () => {
  const names = (command) => outdated([run(command), edit()])
  assert.deepEqual(names('bash -lc "npm run check && npm run test:e2e"'), [
    'npm run check',
    'npm run test:e2e'
  ])
  assert.deepEqual(names("powershell.exe -Command 'cargo test'"), ['cargo test'])
  assert.deepEqual(names('npx tsc --noEmit'), ['tsc'])
  assert.deepEqual(names('node --experimental-strip-types --test tests/a.mjs'), [
    'node --experimental-strip-types --test'
  ])
})
