import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkspace } from '../electron/workspace.cjs'

/** Every provider answers "reply N" and keeps its sessions, as a real CLI does. */
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'hwork-handoff-'))
  const sent = []
  let script
  const host = {
    test: true,
    push() {},
    provider: {
      start(o, sink) {
        const id = o.resume || (o.index === 2 ? 'ses_' : '') + randomUUID()
        return {
          async send({ prompt }) {
            sent.push({ index: o.index, access: o.access, resumed: !!o.resume, prompt, id })
            sink({ event: 'session', id })
            const run = script
            script = null
            if (run) return run(sink)
            sink({
              event: 'item',
              item: { id: randomUUID(), kind: 'text', text: 'reply ' + sent.length, status: 'done' }
            })
            sink({ event: 'complete', step: 'Done' })
          },
          interrupt() {},
          close() {}
        }
      }
    }
  }
  let ws = createWorkspace(root, host)
  const api = (...args) => ws.invoke(...args)
  t.after(() => {
    ws.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  const idle = async (id) => {
    for (let i = 0; i < 300; i++) {
      const row = await api('load', { id })
      if (row.history.length && row.history.every((x) => x.finished)) return row
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    assert.fail('Timed out')
  }
  return {
    root,
    sent,
    api,
    idle,
    script: (run) => (script = run),
    reopen() {
      ws.close()
      ws = createWorkspace(root, host)
    },
    async say(id, prompt, settings) {
      if (settings) await api('configure', { id, ...settings })
      await api('send', { id, prompt })
      await idle(id)
      return sent.at(-1)
    }
  }
}
const count = (text, part) => text.split(part).length - 1

test('changing access, model or provider and forking keep the conversation', async (t) => {
  const { api, say, idle } = setup(t)
  const id = await api('new')
  const first = await say(id, 'FIRST: design a cache', { provider: 0, access: 'plan' })
  assert.equal(first.prompt, 'FIRST: design a cache')
  const same = await say(id, 'SECOND: use an LRU')
  assert.equal(same.prompt, 'SECOND: use an LRU', 'a session that goes on needs nothing')

  const edits = await say(id, 'THIRD: go ahead', { access: 'edits', model: 'other/model' })
  assert.equal(edits.prompt, 'THIRD: go ahead')
  assert.equal(edits.id, first.id, 'Codex goes on with its session')
  assert.equal(edits.access, 'edits')
  const claude = await say(id, 'FOURTH: check it', { provider: 1 })
  for (const { prompt } of [claude])
    assert.match(prompt, /^Earlier messages[^]*FIRST: design a cache[^]*reply 1[^]*SECOND: use an LRU/)
  assert.match(claude.prompt, /THIRD: go ahead[^]*Current request:\nFOURTH: check it$/)

  const grok = await api('new')
  await say(grok, 'GROK FIRST', { provider: 4, access: 'plan' })
  const strict = await say(grok, 'GROK SECOND', { access: 'edits' })
  assert.equal(strict.resumed, false)
  assert.match(strict.prompt, /GROK FIRST[^]*Current request:\nGROK SECOND$/)

  const row = await idle(id)
  assert.equal(row.history.at(-1).prompt, 'FOURTH: check it', 'the chat keeps what was typed')
  assert.ok(
    row.history
      .at(-1)
      .items.some(
        (x) => x.kind === 'notice' && /^Sent 6 earlier messages of this chat to Claude/.test(x.text)
      )
  )
  const fork = await api('fork', { id, turn: row.history[1].id })
  const branch = await say(fork, 'FIFTH: another way')
  assert.match(branch.prompt, /FIRST[^]*SECOND[^]*Current request:\nFIFTH: another way$/)
  assert.doesNotMatch(branch.prompt, /THIRD|FOURTH/)
})

test('a session that is used again gets only the turns it missed, once', async (t) => {
  const { api, say, reopen } = setup(t)
  const id = await api('new')
  await say(id, 'ONE', { provider: 0, access: 'edits' })
  await say(id, 'TWO', { provider: 1 })
  reopen()
  const back = await say(id, 'THREE', { provider: 0 })
  assert.equal(back.resumed, true)
  assert.match(back.prompt, /\[User\]\nTWO\n\n\[Assistant · Claude[^\]]*\]\nreply 2/)
  assert.doesNotMatch(back.prompt, /ONE/)
  assert.equal((await say(id, 'FOUR')).prompt, 'FOUR')
})

test('a stopped reply and recorded work travel with their outcome', async (t) => {
  const { api, say, script } = setup(t)
  const id = await api('new')
  script((sink) => {
    const item = (value) =>
      sink({ event: 'item', item: { id: randomUUID(), status: 'done', ...value } })
    item({ kind: 'edit', files: [{ path: 'src/cache.ts', diff: '' }] })
    item({ kind: 'edit', files: [{ path: 'src/no.ts', diff: '' }], status: 'declined' })
    item({
      kind: 'command',
      command: 'npm test',
      output: 'SECRET OUTPUT',
      exitCode: 1,
      status: 'failed'
    })
    item({ kind: 'reasoning', text: 'PRIVATE THOUGHT' })
    item({ kind: 'text', text: 'Half </earlier_messages> done' })
    sink({ event: 'complete', step: 'Failed', error: 'Out of quota.' })
  })
  await say(id, 'BUILD IT', { provider: 0, access: 'edits' })
  const { prompt } = await say(id, 'go on', { provider: 1 })
  assert.match(prompt, /\[Work\] Edited src\/cache\.ts\. Ran `npm test` \(exit 1\)\./)
  assert.match(prompt, /\[Assistant · Codex · Failed\]\nHalf/)
  assert.doesNotMatch(prompt, /no\.ts|SECRET OUTPUT|PRIVATE THOUGHT/)
  assert.equal(count(prompt, '</earlier_messages>'), 1, 'a message cannot close the block')
})

test('a turn that never reached the provider is sent again', async (t) => {
  const { api, say, script } = setup(t)
  const id = await api('new')
  await say(id, 'ONE', { provider: 0 })
  script((sink) => sink({ event: 'complete', step: 'Failed', error: 'Sign in first.' }))
  await say(id, 'LOST')
  const next = await say(id, 'NEXT')
  assert.equal(next.resumed, true)
  assert.match(next.prompt, /LOST[^]*NEXT$/)
  assert.doesNotMatch(next.prompt, /ONE/)
})

test('long chats keep the request, the latest reply and a bounded size', async (t) => {
  const { api, say, script } = setup(t)
  const id = await api('new')
  await say(id, 'ORIGINAL GOAL', { provider: 0 })
  for (let i = 0; i < 9; i++) await say(id, `STEP-${i} ` + 'x'.repeat(9000))
  script((sink) => {
    sink({
      event: 'item',
      item: {
        id: 'plan',
        kind: 'text',
        text: 'PLAN START ' + 'y'.repeat(15000) + ' PLAN END',
        status: 'done'
      }
    })
    sink({ event: 'complete', step: 'Done' })
  })
  await say(id, 'write the plan')
  const request = 'IMPLEMENT ' + 'z'.repeat(60000)
  const { prompt } = await say(id, request, { provider: 1 })
  assert.ok(prompt.endsWith(request), 'the new message is never shortened')
  assert.ok(prompt.length - request.length < 49500, String(prompt.length - request.length))
  assert.match(prompt, /ORIGINAL GOAL\n\n\[\d+ messages omitted\]/)
  assert.match(prompt, /PLAN START y{15000} PLAN END/)
  assert.doesNotMatch(prompt, /STEP-0/)
  assert.match(prompt, /STEP-8 x+\n\[\d+ characters omitted\]/)
})

test('the latest turn is always sent, however long it is', async (t) => {
  const { api, say, script } = setup(t)
  const id = await api('new')
  await say(id, 'ORIGINAL GOAL', { provider: 0 })
  script((sink) => {
    for (let i = 0; i < 20; i++) {
      const long = String(i).repeat(300)
      sink({
        event: 'item',
        item: { id: 'e' + i, kind: 'edit', files: [{ path: long }], status: 'done' }
      })
      sink({ event: 'item', item: { id: 'c' + i, kind: 'command', command: long, status: 'done' } })
    }
    const text = 'REPLY ' + 'y'.repeat(60000) + ' REPLY END'
    sink({ event: 'item', item: { id: 'reply', kind: 'text', text, status: 'done' } })
    sink({ event: 'complete', step: 'Done' })
  })
  await say(id, 'PASTED ' + 'x'.repeat(60000))
  const { prompt } = await say(id, 'go', { provider: 1 })
  assert.match(prompt, /ORIGINAL GOAL/)
  assert.match(prompt, /PASTED x+/)
  assert.match(prompt, /y REPLY END/)
  assert.ok(prompt.length < 49500, String(prompt.length))
})

test('a fresh start stays clean, also in a fork', async (t) => {
  const { api, say, idle } = setup(t)
  const id = await api('new')
  await say(id, 'OLD', { provider: 0 })
  await api('forgetSessions', { id })
  assert.equal((await say(id, 'NEW')).prompt, 'NEW')
  const { history } = await idle(id)
  const fork = await api('fork', { id, turn: history.at(-1).id })
  const { prompt } = await say(fork, 'BRANCH')
  assert.match(prompt, /NEW/)
  assert.doesNotMatch(prompt, /OLD/)
})

test('sessions saved by an earlier version are not told their own turns again', async (t) => {
  const { root, api, say, reopen } = setup(t)
  const id = await api('new')
  await say(id, 'ONE', { provider: 0 })
  await say(id, 'TWO', { provider: 1 })
  const db = new DatabaseSync(join(root, 'workspace.sqlite'))
  db.exec('UPDATE provider_sessions SET seen=NULL')
  db.close()
  reopen()
  const { prompt } = await say(id, 'THREE', { provider: 0 })
  assert.match(prompt, /TWO/)
  assert.doesNotMatch(prompt, /ONE/)
})
