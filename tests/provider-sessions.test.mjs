import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { createSessions } from '../electron/sessions.cjs'
import { argsFor, run } from '../electron/provider.cjs'

const scope = {
  thread: 'chat',
  index: 0,
  exe: 'test.exe',
  folder: 'project',
  write: false,
  model: 'demo'
}
const done = (sessionId) => ({ step: 'Done', text: 'answer', error: '', sessionId })
function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  return { db, sessions: createSessions(db) }
}
function fixture(options, events, exitCode = 0) {
  const updates = []
  let args,
    input = ''
  const processRun = run(
    { ...options, prompt: 'only the new message' },
    (u) => updates.push(u),
    (_, argv, opts) => {
      args = argv
      assert.equal(opts.shell, false)
      assert.equal(opts.cwd, options.folder)
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough()
      })
      child.stdin.on('data', (data) => (input += data.toString()))
      child.stdin.once('finish', () => {
        const data = events.map((e) => JSON.stringify(e)).join('\n')
        child.stdout.write(data.slice(0, 8))
        child.stdout.end(data.slice(8))
        child.emit('close', exitCode)
      })
      return child
    }
  )
  return processRun.finished.then((result) => ({ args, updates, input, result }))
}
function frames(index, id) {
  if (index === 0)
    return [
      { type: 'thread.started', thread_id: id },
      { type: 'item.completed', item: { type: 'agent_message', text: 'replayed history' } },
      { type: 'turn.started' },
      { type: 'item.completed', item: { type: 'agent_message', text: 'answer' } },
      { type: 'turn.completed', usage: { input_tokens: 2, output_tokens: 5 } }
    ]
  if (index === 1)
    return [
      { type: 'system', subtype: 'init', session_id: id },
      { type: 'stream_event', event: { delta: { type: 'text_delta', text: 'answer' } } },
      { type: 'result', session_id: id, result: 'answer', usage: { input_tokens: 2, output_tokens: 5 } }
    ]
  return [
    { type: 'step_start', sessionID: id },
    { type: 'text', sessionID: id, part: { text: 'answer' } },
    { type: 'step_finish', sessionID: id, part: { reason: 'stop', tokens: { input: 2, output: 5 } } }
  ]
}
for (const [index, name] of ['Codex', 'Claude', 'OpenCode'].entries()) {
  test(name + ' starts, saves and resumes only the exact session', async (t) => {
    const { db, sessions } = setup(t)
    const profile = { ...scope, index }
    const id = index === 2 ? 'ses_a123456789bcd' : randomUUID()
    const session = sessions.begin(profile)
    assert.equal(sessions.status(profile), 'running')
    assert.throws(() => sessions.begin(profile, { fresh: true }), /busy/)
    const first = await fixture({ ...profile, session }, frames(index, id))
    assert.ok(!first.args.includes('--ephemeral'))
    assert.ok(!first.args.includes(id))
    assert.deepEqual(first.result, { ...done(id), tokens: 7 })
    assert.ok(first.updates.every((u) => !('sessionId' in u)))
    sessions.finish(session, first.result)
    const reopened = createSessions(db)
    assert.equal(reopened.has(profile), true)
    const next = reopened.begin(profile)
    const second = await fixture({ ...profile, session: next }, frames(index, id))
    assert.deepEqual(second.result, { ...done(id), tokens: 7 })
    assert.equal(second.input, 'only the new message')
    assert.ok(second.args.includes(id))
    assert.ok(second.args.includes(['resume', '--resume', '--session'][index]))
    assert.ok(!second.args.includes('--last'))
    if (index === 0) assert.ok(second.args.indexOf('read-only') < second.args.indexOf('resume'))
    if (index === 1) assert.ok(second.args.includes('plan'))
    reopened.finish(next, second.result)
    const fresh = reopened.begin(profile, { fresh: true })
    assert.equal(fresh.resume, null)
    const reused = await fixture({ ...profile, session: fresh }, frames(index, id))
    assert.equal(reused.result.step, 'Failed')
    assert.equal(reused.updates.length, 0)
  })
}

test('session binding includes thread, project, profile, provider, model and permissions', (t) => {
  const { sessions } = setup(t)
  const id = randomUUID()
  sessions.finish(sessions.begin(scope), done(id))
  for (const change of [
    { thread: 'another' },
    { index: 1 },
    { profileId: 'second' },
    { folder: 'other' },
    { model: 'different' },
    { write: true }
  ]) {
    const target = { ...scope, ...change }
    assert.equal(sessions.status(target), 'new')
    const session = sessions.begin(target)
    assert.equal(session.resume, null)
    sessions.finish(session, done(randomUUID()))
  }
  assert.equal(sessions.status({ ...scope, exe: 'updated.exe' }), 'ready', 'a CLI update keeps it')
  assert.throws(() => sessions.begin({ ...scope, task: true }), /foreground/)
  const session = sessions.begin(scope)
  assert.equal(session.resume, id)
  assert.throws(
    () =>
      run(
        { ...scope, write: true, session },
        () => {},
        () => assert.fail('Unexpected process launch')
      ),
    /scope/
  )
  assert.throws(
    () =>
      run(
        { ...scope, thread: 'other', session },
        () => {},
        () => assert.fail('Unexpected process launch')
      ),
    /scope/
  )
  assert.throws(
    () =>
      run(
        { ...scope, session: { ...session } },
        () => {},
        () => assert.fail('Unexpected process launch')
      ),
    /scope/
  )
  assert.throws(() => argsFor(0, '', true, { resume: '--last' }), /Invalid/)
  sessions.invalidate(0)
  assert.throws(
    () =>
      run(
        { ...scope, session },
        () => {},
        () => assert.fail('Unexpected process launch')
      ),
    /scope/
  )
  sessions.finish(session, done(id))
  assert.equal(sessions.status(scope), 'new')
  assert.equal(sessions.has({ ...scope, index: 1 }), true)
  sessions.forget(scope.thread)
  assert.equal(sessions.has({ ...scope, index: 1 }), false)
})
test('native CLI errors do not expose internal diagnostics or resume identifiers', async (t) => {
  const { sessions } = setup(t)
  const session = sessions.begin(scope)
  const id = randomUUID()
  const { result } = await fixture({ ...scope, session }, [
    { type: 'error', message: 'diagnostics ' + id }
  ])
  assert.equal(result.step, 'Failed')
  assert.ok(!result.error.includes(id))
  assert.equal(result.sessionId, undefined)
  sessions.finish(session, result)
  assert.equal(sessions.status(scope), 'interrupted')
})
test('stopped, failed or interrupted turns require explicit recovery', (t) => {
  const { db, sessions } = setup(t)
  const ticket = sessions.begin(scope)
  const restarted = createSessions(db)
  assert.equal(restarted.status(scope), 'interrupted')
  assert.throws(() => restarted.begin(scope), /fresh/)
  const replacement = restarted.begin(scope, { fresh: true })
  sessions.finish(ticket, done(randomUUID()))
  assert.equal(restarted.status(scope), 'running')
  restarted.finish(replacement, { step: 'Stopped' })
  assert.throws(() => restarted.begin(scope), /fresh/)
  const missing = done(null)
  restarted.finish(restarted.begin(scope, { fresh: true }), missing)
  assert.equal(missing.step, 'Failed')
  assert.equal(missing.text, '')
  assert.equal(restarted.status(scope), 'interrupted')
})
test('duplicate, malformed or mismatched session output never reaches the renderer', async (t) => {
  const { sessions } = setup(t)
  const id = randomUUID()
  sessions.finish(sessions.begin(scope), done(id))
  const other = { ...scope, thread: 'another' }
  const collision = done(id)
  sessions.finish(sessions.begin(other), collision)
  assert.equal(collision.step, 'Failed')
  for (const [target, received] of [
    [scope, randomUUID()],
    [other, id],
    [{ ...scope, thread: 'third' }, '--last']
  ]) {
    const session = sessions.begin(target, { fresh: target === other })
    const { updates, result } = await fixture({ ...target, session }, frames(0, received))
    assert.equal(updates.length, 0)
    assert.equal(result.step, 'Failed')
    assert.equal(result.text, '')
    sessions.finish(session, result)
    assert.equal(sessions.status(target), 'interrupted')
  }
})
test('missing completion, absent session ID or CLI failure never trigger fallback', async (t) => {
  const { sessions } = setup(t)
  const id = randomUUID()
  for (const [i, events] of [
    frames(0, id).slice(0, -1),
    frames(0, id).slice(1),
    frames(0, id)
  ].entries()) {
    const session = sessions.begin(scope, { fresh: true })
    const { result } = await fixture({ ...scope, session }, events, i === 2 ? 1 : 0)
    assert.equal(result.step, 'Failed')
    assert.equal(result.sessionId, undefined)
    sessions.finish(session, result)
    assert.throws(() => sessions.begin(scope), /fresh/)
  }
})
