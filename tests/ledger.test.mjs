import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { createAnalytics } from '../electron/analytics.cjs'
import { createLedger, homes } from '../electron/ledger/index.cjs'
import { band, listedPrice, priceOf } from '../electron/ledger/prices.cjs'
import { openStore } from '../electron/ledger/store.cjs'

const now = Date.now()
const iso = (ago) => new Date(now - ago).toISOString()
const lines = (rows) => rows.map((row) => JSON.stringify(row) + '\n').join('')
function claude(id, usage, extra = {}) {
  const { model = 'claude-opus-5-6', ago = 60000, session = 's1', cwd = 'C:\\work\\app\\src' } = extra
  return {
    type: 'assistant',
    timestamp: iso(ago),
    sessionId: session,
    cwd,
    requestId: 'r' + id,
    message: { id: 'm' + id, model, content: 'private text', usage }
  }
}
const tokens = (input, cached, output) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  output_tokens: output,
  total_tokens: input + output
})
const counted = (ago, last, total) => ({
  type: 'event_msg',
  timestamp: iso(ago),
  payload: { type: 'token_count', info: { last_token_usage: last, total_token_usage: total } }
})
const meta = (id, extra) => ({
  type: 'session_meta',
  timestamp: iso(90000),
  payload: { id, cwd: 'C:\\work\\app', ...extra }
})
const context = { type: 'turn_context', timestamp: iso(89000), payload: { model: 'gpt-6.3-astra' } }

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-ledger-'))
  const roots = [0, 1].map((provider) => ({ provider, folder: path.join(root, 'cli-' + provider) }))
  for (const { folder } of roots) fs.mkdirSync(path.join(folder, 'deep'), { recursive: true })
  const store = openStore(path.join(root, 'usage.sqlite'))
  t.after(() => {
    store.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  })
  return {
    root,
    roots,
    store,
    file: (provider, name) => path.join(roots[provider].folder, 'deep', name),
    scan: () => store.scan(roots, 0),
    cells: () => [...store.cells(0, now)]
  }
}
const total = (cells, key) => cells.reduce((sum, cell) => sum + cell[key], 0)

test('Claude replies are counted once across content blocks, resumed files and later reads', async (t) => {
  const { store, file, scan, cells } = setup(t)
  const partial = { input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 1 }
  const final = {
    ...partial,
    cache_creation_input_tokens: 40,
    cache_creation: { ephemeral_1h_input_tokens: 30 },
    output_tokens: 50,
    speed: 'fast',
    iterations: [
      { type: 'advisor_message', model: 'claude-haiku-5-5', input_tokens: 7, output_tokens: 3 }
    ]
  }
  fs.writeFileSync(
    file(1, 'a.jsonl'),
    lines([{ type: 'user', message: { content: '"usage"' } }, claude(1, partial), claude(1, final)]) +
      'broken "usage"\n' +
      lines([claude(9, final, { model: '<synthetic>' })])
  )
  fs.writeFileSync(file(1, 'b.jsonl'), lines([claude(1, final, { session: 's2' })]))
  assert.deepEqual(await scan(), { files: 2, failed: 0 })
  let rows = cells()
  const main = rows.find((row) => row.model === 'claude-opus-5-6')
  assert.deepEqual(
    [main.input, main.cacheRead, main.cacheWrite, main.write1h, main.output, main.speed],
    [5, 100, 40, 30, 50, 'fast']
  )
  assert.equal(rows.find((row) => row.model === 'claude-haiku-5-5').output, 3)
  assert.equal(rows.length, 2)

  // An unfinished line waits for its end, and only the new part is read.
  const next = lines([claude(2, { input_tokens: 1, output_tokens: 10 })])
  fs.appendFileSync(file(1, 'a.jsonl'), next.slice(0, 60))
  await scan()
  assert.equal(total(cells(), 'output'), 53)
  fs.appendFileSync(file(1, 'a.jsonl'), next.slice(60))
  await scan()
  assert.equal(total(cells(), 'output'), 63)

  // History stays after the CLI cleans up, and a rewritten file is read from its start.
  fs.rmSync(file(1, 'b.jsonl'))
  fs.writeFileSync(
    file(1, 'a.jsonl'),
    lines([claude(3, { input_tokens: 1, output_tokens: 7 })]).padStart(3000)
  )
  await scan()
  rows = cells()
  assert.equal(total(rows, 'output'), 70)
  assert.deepEqual(store.providers(), [1])
})

test('Codex snapshots become requests, without repeats, forks or cumulative totals', async (t) => {
  const { file, scan, cells } = setup(t)
  const first = tokens(100, 60, 10)
  const second = tokens(200, 150, 20)
  const both = tokens(300, 210, 30)
  fs.writeFileSync(
    file(0, 'a.jsonl'),
    lines([
      meta('one'),
      {
        type: 'event_msg',
        timestamp: iso(89500),
        payload: { type: 'thread_settings_applied', thread_settings: { service_tier: 'priority' } }
      },
      context,
      counted(80000, first, first),
      counted(79000, first, first),
      counted(70000, second, both),
      counted(70000, second, both)
    ])
  )
  fs.writeFileSync(
    file(0, 'fork.jsonl'),
    lines([
      meta('two', { forked_from_id: 'one' }),
      meta('one'),
      { ...context, timestamp: iso(89990) },
      counted(89980, first, first),
      counted(89960, second, both),
      counted(50000, tokens(400, 0, 5), tokens(700, 210, 35))
    ])
  )
  const ledger = [
    meta('three'),
    context,
    {
      type: 'token_usage_record',
      timestamp: iso(60000),
      payload: { response_id: 'x', usage: tokens(50, 0, 4) }
    },
    counted(59000, tokens(50, 0, 4), tokens(50, 0, 4))
  ]
  fs.writeFileSync(file(0, 'c.jsonl.zst'), zlib.zstdCompressSync(Buffer.from(lines(ledger))))
  assert.equal((await scan()).failed, 0)
  const rows = cells()
  const by = (thread) => rows.filter((row) => row.thread === thread)
  assert.deepEqual(
    [total(by('one'), 'input'), total(by('one'), 'cacheRead'), total(by('one'), 'output')],
    [90, 210, 30]
  )
  assert.equal(by('one')[0].speed, 'fast')
  assert.equal(total(by('one'), 'turns'), 2)
  assert.deepEqual([total(by('two'), 'input'), total(by('two'), 'output')], [400, 5])
  assert.deepEqual([total(by('three'), 'input'), total(by('three'), 'turns')], [50, 1])
  assert.ok(rows.every((row) => row.model === 'gpt-6.3-astra' && row.folder === 'C:\\work\\app'))
})

test('listed prices follow context size, speed and cache duration, and a saved price wins', () => {
  const cell = {
    model: 'gpt-6.3-astra',
    input: 1e6,
    output: 0,
    cacheRead: 1e6,
    cacheWrite: 0,
    cost: null
  }
  const [input, , cached] = listedPrice('openai/gpt-6.3-astra').rate
  assert.ok(input > cached && cached > 0)
  const plain = priceOf(cell)
  assert.ok(Math.abs(plain.cost - input - cached) < 1e-9)
  assert.ok(Math.abs(plain.saved - (input - cached)) < 1e-9)
  assert.ok(priceOf({ ...cell, band: band(300000) }).cost > plain.cost)
  const fast = priceOf({ ...cell, speed: 'fast' })
  assert.ok(Math.abs(fast.cost - plain.cost - fast.premium) < 1e-9 && fast.premium > 0)

  const written = { ...cell, model: 'claude-opus-5-6', input: 0, cacheRead: 0, cacheWrite: 1e6 }
  assert.ok(priceOf({ ...written, write1h: 1e6 }).cost > priceOf(written).cost)
  assert.equal(listedPrice('anthropic/claude-opus-5.6[1m]'), listedPrice('claude-opus-5-6'))
  assert.equal(priceOf({ ...cell, model: 'unknown-model' }), null)

  const reported = priceOf({ ...cell, cost: 3 })
  assert.equal(reported.cost, 3)
  assert.ok(Math.abs(reported.costs.input + reported.costs.cacheRead - 3) < 1e-9)
  const custom = { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }
  assert.equal(priceOf({ ...cell, cost: 3 }, custom).cost, 2)
})

test('a report joins session files with hwork runs of other providers, in a worker that can close', async (t) => {
  const { root, roots, file } = setup(t)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE turns(id TEXT PRIMARY KEY,thread,provider,started,finished,task,step,tokens);
 CREATE TABLE copied_turns(id);CREATE TABLE threads(id,folder,title);INSERT INTO threads VALUES('t','C:\\work\\app','T')`)
  for (const [id, provider] of [
    ['a', 1],
    ['b', 2]
  ])
    db.prepare('INSERT INTO turns VALUES(?,?,?,?,?,0,?,?)').run(
      id,
      't',
      provider,
      now - 60000,
      now - 50000,
      'Done',
      500
    )
  fs.writeFileSync(file(1, 'a.jsonl'), lines([claude(1, { input_tokens: 10, output_tokens: 20 })]))
  const states = []
  let done
  const finished = new Promise((resolve) => (done = resolve))
  const ledger = createLedger({
    root,
    roots: [...roots, { provider: 0, folder: path.join(root, 'missing') }],
    changed: (state) => {
      states.push(state)
      if (!state.reading) done()
    }
  })
  const { invoke } = createAnalytics(db, Date.now, ledger)
  assert.equal(invoke({ op: 'read', days: 30 }).reading, true)
  await finished
  assert.equal(states.at(-1).failed, 0)
  assert.equal(invoke({ op: 'read', days: 7 }).reading, false, 'a recent read is reused')

  const all = await invoke({ days: 1, scope: 'all' })
  assert.deepEqual(
    all.providers.map((row) => [row.provider, row.tokens]),
    [
      [2, 500],
      [1, 30]
    ]
  )
  assert.equal(all.hours.length, 24)
  assert.equal(
    all.hours.reduce((sum, slot) => sum + (slot.by[1]?.tokens ?? 0), 0),
    30
  )
  assert.deepEqual(
    all.projects.map((row) => row.folder),
    ['C:\\work\\app'],
    'subfolders count for their project'
  )
  assert.equal(all.threads.length, 0)
  assert.equal((await invoke({ days: 1, scope: 'all', hidden: [2] })).total.tokens, 30)
  assert.equal(
    (await invoke({ days: 7, scope: 'all', provider: 1, model: 'claude-opus-5-6' })).total.turns,
    1
  )
  assert.equal(invoke({ days: 1 }).total.tokens, 1000)
  assert.throws(() => invoke({ hidden: ['x'] }))
  await ledger.close()
  assert.equal((await invoke({ days: 1, scope: 'all' })).total.tokens, 530, 'it starts again on demand')
  await ledger.close()
})

test('a longer period asked for during a read is read afterwards', async (t) => {
  const { root, roots, file } = setup(t)
  const old = file(1, 'old.jsonl')
  fs.writeFileSync(old, lines([claude(1, { input_tokens: 10, output_tokens: 20 })]))
  const past = new Date(Date.now() - 200 * 86400000)
  fs.utimesSync(old, past, past)
  let done
  const finished = new Promise((resolve) => (done = resolve))
  const ledger = createLedger({ root, roots, changed: (state) => !state.reading && done() })
  ledger.refresh(7)
  ledger.refresh(0)
  await finished
  assert.equal((await ledger.report({ days: 0 }, [], [], Date.now())).total.tokens, 30)
  await ledger.close()
})

test('session folders follow the environment of each CLI', () => {
  const [sessions, archived, claudeHome] = homes({ CODEX_HOME: '/c', CLAUDE_CONFIG_DIR: '/d' })
  assert.deepEqual(
    [sessions, archived, claudeHome].map((row) => row.folder),
    [path.join('/c', 'sessions'), path.join('/c', 'archived_sessions'), path.join('/d', 'projects')]
  )
})
