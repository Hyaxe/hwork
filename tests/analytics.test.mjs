import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createAnalytics, createMeter } from '../electron/analytics.cjs'
import { run } from '../electron/provider.cjs'
import { spawn } from 'node:child_process'

const now = new Date(2026, 2, 11, 13, 20).getTime()
function fixture(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE turns(id TEXT PRIMARY KEY,thread,provider,started,finished,task,step,tokens);
 CREATE TABLE copied_turns(id TEXT PRIMARY KEY);CREATE TABLE threads(id TEXT PRIMARY KEY,folder,title);
 INSERT INTO threads VALUES('f','folder','F'),('s','','S')`)
  const analytics = createAnalytics(db, () => now)
  function turn(
    id,
    { at = now, provider = 0, thread = 'f', task = 0, step = 'Done', tokens = 100 } = {},
    meter
  ) {
    db.prepare('INSERT INTO turns VALUES(?,?,?,?,?,?,?,?)').run(
      id,
      thread,
      provider,
      at - 2000,
      step ? at : null,
      task,
      step,
      tokens
    )
    if (meter) analytics.record(id, '', meter.snapshot())
  }
  return { db, turn, ...analytics }
}

test('Codex reports inclusive input and reasoning, and repeated totals replace prior snapshots', () => {
  const m = createMeter(0, 'test')
  m.observe(
    {},
    {
      input_tokens: 100,
      cached_input_tokens: 12,
      cache_write_input_tokens: 4,
      output_tokens: 30,
      reasoning_output_tokens: 9
    }
  )
  m.observe(
    {},
    {
      input_tokens: 101,
      cached_input_tokens: 12,
      cache_write_input_tokens: 4,
      output_tokens: 30,
      reasoning_output_tokens: 9
    }
  )
  assert.equal(m.total(), 131)
  assert.deepEqual(m.snapshot().usage, {
    input: 85,
    cacheRead: 12,
    cacheWrite: 4,
    output: 30,
    reasoning: 9
  })
  const invalid = createMeter(0)
  invalid.observe({}, { input_tokens: 100, cached_input_tokens: 200, output_tokens: 2 })
  assert.equal(invalid.snapshot().usage, null)
})

test('Claude cache amounts are additive and zero reported costs stay known', () => {
  const m = createMeter(1, 'profile')
  m.observe(
    { type: 'result', modelUsage: { 'model-a': {} }, total_cost_usd: 0 },
    {
      input_tokens: 20,
      cache_read_input_tokens: 8,
      cache_creation_input_tokens: 3,
      output_tokens: 9,
      thinking_tokens: 6
    }
  )
  assert.equal(m.total(), 40)
  assert.equal(m.snapshot().cost, 0)
  assert.equal(m.snapshot().model, 'model-a')
  assert.equal(m.snapshot().usage.reasoning, 6)
})

test('OpenCode steps accumulate reasoning and both cache fields with cost', () => {
  const m = createMeter(2)
  for (let i = 0; i < 2; i++)
    m.observe(
      { type: 'step_finish', part: { cost: 0.2, modelID: 'example' } },
      { input: 50, cache: { read: 3, write: 2 }, output: 10, reasoning: 5 }
    )
  assert.equal(m.total(), 140)
  assert.equal(m.snapshot().cost, 0.4)
  assert.equal(m.snapshot().usage.output, 30)
  m.observe({ type: 'step_finish', part: {} }, { input: 1, output: 1 })
  assert.equal(m.snapshot().cost, null)
})

test('dated reports exclude imported, copied and running turns and include agents, legacy and failed records', (t) => {
  const { db, turn, invoke } = fixture(t)
  turn('old', { at: new Date(2026, 2, 10, 12, 59).getTime() })
  turn('task', { provider: 1, thread: 's', task: 1, step: 'Failed' })
  turn('recent')
  turn('copy')
  db.exec("INSERT INTO copied_turns VALUES('copy')")
  turn('legacy', { step: 'Imported' })
  turn('running', { step: null })
  const data = invoke({ days: 1 })
  assert.equal(data.total.tokens, 200)
  assert.equal(data.total.failed, 1)
  assert.equal(data.total.agents, 1)
  assert.equal(data.total.activeDays, 1)
  assert.equal(data.total.durationMs, 4000)
  assert.equal(data.total.threads, 2)
  assert.equal(data.previous.tokens, 100)
  assert.equal(data.hours.length, 24)
  assert.equal(data.hours[23].tokens, 200)
  assert.equal(data.hours[23].at, +new Date(2026, 2, 11, 13))
  assert.equal(data.hours[23].by[1].tokens, 100)
  assert.equal(data.projects.length, 2)
  assert.equal(data.providers.length, 2)
  assert.equal(data.total.unpricedTokens, 200)
  assert.equal(data.total.measured, 0)
  assert.equal(invoke({ days: 0 }).days.length, 2)
  assert.equal(invoke({ days: 7, folder: '' }).total.tokens, 100)
  assert.equal(invoke({ days: 7, provider: 0 }).days.length, 7)
  assert.equal(invoke({ days: 7, thread: 'f' }).total.tokens, 200)
  assert.throws(() => invoke({ days: -1 }))
})

test('saved prices apply retroactively, replace reported cost and reject invalid values', (t) => {
  const { turn, invoke } = fixture(t)
  const m = createMeter(1, 'a')
  m.observe({ type: 'result' }, { input_tokens: 70, output_tokens: 20, cache_read_input_tokens: 10 })
  turn('a', { provider: 1 }, m)
  m.observe(
    { type: 'result', total_cost_usd: 0.1 },
    { input_tokens: 70, output_tokens: 20, cache_read_input_tokens: 10 }
  )
  turn('b', { provider: 1 }, m)
  const price = { provider: 1, model: 'a', input: 2, output: 5, cacheRead: 1, cacheWrite: 2 }
  for (const input of [-1, Infinity, NaN, '1', null])
    assert.throws(() => invoke({ op: 'price', price: { ...price, input } }))
  invoke({ op: 'price', price })
  const total = invoke().total
  assert.ok(Math.abs(total.estimated - 0.0005) < 1e-12)
  assert.ok(Math.abs(total.cost - 0.0005) < 1e-12)
  assert.ok(Math.abs(total.cacheSavings - 0.00002) < 1e-12)
  assert.ok(Math.abs(total.costs.input - 0.00028) < 1e-12)
  assert.equal(total.priced, 2)
  assert.equal(total.unpriced, 0)
  invoke({ op: 'deletePrice', price })
  assert.equal(invoke().total.unpriced, 1)
  assert.equal(invoke().total.cost, 0.1)
})

test('a model can count as another one, and undoing it brings it back', (t) => {
  const { turn, invoke } = fixture(t)
  const m = createMeter(0, 'orbit-preview')
  m.observe({}, { input_tokens: 100, output_tokens: 10 })
  turn('a', {}, m)
  const alias = { provider: 0, model: m.snapshot().model, target: 'gpt-6.3-astra' }
  assert.equal(invoke().total.unpriced, 1)
  invoke({ op: 'alias', alias })
  const report = invoke()
  assert.deepEqual(
    report.aliases.map((row) => ({ ...row })),
    [alias]
  )
  assert.deepEqual(
    report.models.map((row) => row.model),
    ['gpt-6.3-astra']
  )
  assert.ok(report.total.cost > 0)
  assert.equal(invoke({ model: 'gpt-6.3-astra' }).total.turns, 1)
  assert.throws(() => invoke({ op: 'alias', alias: { ...alias, target: alias.model } }))
  assert.throws(() => invoke({ op: 'alias', alias: { ...alias, target: 'a b' } }))
  invoke({ op: 'alias', alias: { ...alias, target: '' } })
  assert.equal(invoke().total.unpriced, 1)
})

test('passive limits are time bounded, allowlisted and cleared on profile switch', (t) => {
  const { turn, invoke, clearLimits } = fixture(t)
  const m = createMeter(1)
  t.mock.method(Date, 'now', () => now)
  for (const rateLimitType of ['five_hour', 'unknown'])
    m.observe({
      type: 'rate_limit_event',
      rate_limit_info: {
        rateLimitType,
        utilization: 0.7,
        resetsAt: now / 1000 + 500,
        private: 'private'
      }
    })
  turn('a', { provider: 1 }, m)
  assert.deepEqual(invoke().limits, [
    { provider: 1, label: '5h', minutes: 300, used: 70, updated: now, reset: now + 500000 }
  ])
  clearLimits(1)
  assert.equal(invoke().limits.length, 0)
})

test('provider process exposes metrics to the host without altering reply shape', async () => {
  const cli = run(
    { index: 1, folder: process.cwd(), prompt: 'demo', exe: 'test' },
    () => {},
    (_exe, _args, options) =>
      spawn(
        process.execPath,
        [
          '-e',
          `process.stdin.resume(); console.log(JSON.stringify({type:'result',model:'first',result:'ok',usage:{input_tokens:3,output_tokens:5,cache_creation_input_tokens:8},total_cost_usd:0.2}))`
        ],
        options
      )
  )
  const answer = await cli.finished
  assert.deepEqual(answer, { text: 'ok', step: 'Done', tokens: 16, error: '' })
  assert.equal(cli.metrics().cost, 0.2)
  assert.equal(cli.metrics().model, 'first')
})
