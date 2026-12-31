import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import childProcess from 'node:child_process'
import usage from '../electron/usage.cjs'
import { createAnalytics } from '../electron/analytics.cjs'
import { createLimits } from '../electron/limits.cjs'
import { clean, generate } from '../electron/titles.cjs'

const reset = '2033-05-18T03:33:20.000Z'

test('Claude limits come from a control request that carries no prompt', async (t) => {
  const real = childProcess.spawn
  const fixture = String.raw`
 require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
   const m=JSON.parse(line)
   if(m.type!=='control_request')process.exit(1)
   const reply=response=>console.log(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:m.request_id,response}}))
   if(m.request.subtype==='initialize'){console.log('{"type":"system"}');return reply({account:{email:'private',subscriptionType:'Claude Max'}})}
   if(m.request.subtype==='get_usage'&&m.request.skip_behaviors)reply(JSON.parse(process.argv[1]))
 })`
  let answer
  t.mock.method(childProcess, 'spawn', (_exe, args, options) => {
    assert.ok(args.includes('--strict-mcp-config') && args.includes('--no-session-persistence'))
    return real(process.execPath, ['-e', fixture, JSON.stringify(answer)], options)
  })
  answer = {
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 42, resets_at: reset },
      seven_day: { utilization: 0, resets_at: null },
      model_scoped: [
        { display_name: 'Opus', utilization: 9, resets_at: reset },
        { display_name: '<b>' }
      ],
      extra_usage: { is_enabled: true, used_credits: 5, monthly_limit: 20, utilization: null }
    }
  }
  assert.deepEqual(await usage.readUsage(process.execPath, 1), {
    windows: [
      { label: '5h', used: 42, reset: 2000000000000, minutes: 300 },
      { label: 'Week', used: 0, reset: 0, minutes: 10080 },
      { label: 'Opus week', used: 9, reset: 2000000000000, minutes: 10080 },
      { label: 'Monthly spend', used: 25, reset: 0 }
    ],
    plan: 'Max',
    resets: 0,
    expires: 0
  })
  answer = { rate_limits_available: false }
  await assert.rejects(usage.readUsage(process.execPath, 1), {
    message: 'Claude usage is unavailable.'
  })
})

test('limits are read once per enabled provider and survive a restart', async () => {
  const db = new DatabaseSync(':memory:')
  db.exec(
    'CREATE TABLE turns(id TEXT PRIMARY KEY,thread,provider,started,finished,task,step,tokens);CREATE TABLE copied_turns(id);CREATE TABLE threads(id,folder,title)'
  )
  const profiles = [{ exe: 'codex' }, { exe: 'claude' }, { exe: '', disabled: true }]
  const read = []
  const keys = []
  let changes = 0
  const analytics = createAnalytics(db)
  const limits = createLimits({
    config: () => profiles,
    analytics,
    changed: () => changes++,
    read: async (exe, index) => {
      read.push(exe)
      if (index) throw Error('signed out')
      return {
        windows: [{ label: '5h', used: 12, reset: Date.now() + 60000 }],
        plan: 'Pro',
        resets: 1,
        expires: 0
      }
    },
    redeem: async (_exe, key) => {
      keys.push(key)
      if (keys.length === 1) throw Error('lost')
      return 'reset'
    }
  })
  assert.deepEqual(limits.status(), ['checking', 'checking', 'off'])
  await Promise.all([limits.refresh(), limits.refresh()])
  await limits.refresh()
  assert.deepEqual(read, ['codex', 'claude'])
  assert.equal(changes, 2)
  assert.deepEqual(limits.status(), ['ready', 'unavailable', 'off'])
  profiles[1] = { exe: '', disabled: true }
  await limits.refresh(true)
  assert.deepEqual(read, ['codex', 'claude', 'codex'])
  await assert.rejects(limits.redeem(1), /Turn this provider on/)
  await assert.rejects(limits.redeem(0), /lost/)
  assert.equal(await limits.redeem(0), 'reset')
  assert.equal(keys[0], keys[1], 'a retry after a lost answer keeps its key')
  await limits.redeem(0)
  assert.notEqual(keys[2], keys[1])
  assert.equal(createAnalytics(db).activeLimits()[0].used, 12)
  assert.deepEqual(createAnalytics(db).accounts()[0], { plan: 'Pro', resets: 1, expires: 0 })
  db.close()
})

test('titles use the small model of the same provider, without tools, then the thread model', async () => {
  const calls = []
  const start = (output) => (_exe, args, options) => {
    calls.push(args)
    const { text, code = 0 } = output(args)
    return spawn(
      process.execPath,
      [
        '-e',
        `process.stdin.resume().on('end',()=>{console.log(${JSON.stringify(text)});process.exitCode=${code}})`
      ],
      options
    )
  }
  const request = {
    exe: process.execPath,
    prompt: 'Fix the retry',
    project: 'demo',
    cwd: process.cwd()
  }
  const claude = start(() => ({
    text: JSON.stringify({ structured_output: { title: ' "Retry  delay" ' } })
  }))
  assert.equal(await generate({ ...request, index: 1 }, claude), 'Retry delay')
  assert.equal(calls[0][calls[0].indexOf('--tools') + 1], '')
  assert.equal(calls[0][calls[0].indexOf('--model') + 1], 'haiku')
  assert.ok(!calls[0].join().includes('Fix the retry'), 'the message stays out of the process list')

  calls.length = 0
  const codex = start((args) =>
    args.includes('list')
      ? { text: '[{"name":"a.b","enabled":true},{"name":"off","enabled":false}]' }
      : args.includes('gpt-6-luna')
        ? { text: '', code: 1 }
        : {
            text: '{"type":"item.completed","item":{"type":"agent_message","text":"{\\"title\\":\\"Retry delay\\"}"}}'
          }
  )
  assert.equal(await generate({ ...request, index: 0, model: 'own' }, codex), 'Retry delay')
  const last = calls.at(-1)
  assert.equal(last[last.indexOf('--model') + 1], 'own')
  assert.ok(last.includes('mcp_servers={"a.b"={enabled=false}}') && last.includes('read-only'))
  assert.equal(await generate({ ...request, index: 4 }, codex), '')
  assert.equal(clean('{"other":1}'), '')
  assert.equal(clean('Plain title\nmore'), 'Plain title')
})
