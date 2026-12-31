import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compose, ahead } from '../electron/agent/instructions.cjs'
import { tools as resourceTools } from '../electron/agent/tools.cjs'
import { tools as chatTools } from '../electron/agent/orchestration.cjs'
import { createWorkspace } from '../electron/workspace.cjs'
import { start as acp } from '../electron/providers/acp.cjs'
import { start as codex } from '../electron/providers/codex.cjs'
import { start as claude } from '../electron/providers/claude.cjs'
import { start as pi } from '../electron/providers/pi.cjs'

const names = [...resourceTools, ...chatTools].map((tool) => tool.name)
const mentioned = (text) => names.filter((name) => text.includes(name))

test('the instructions name only tools that the chat has, and stay short', () => {
  assert.deepEqual(mentioned(compose()), [])
  assert.deepEqual(mentioned(compose({ delegates: true, server: 'edge' })), [], 'no tools, no names')
  assert.deepEqual(mentioned(compose({ tools: true })), ['list_resources'])
  assert.ok(mentioned(compose({ tools: true, delegates: true })).includes('delegate_task'))
  assert.match(compose({ tools: true, server: 'edge' }), /terminal_run/)
  const desktop = compose({ tools: true, delegates: true, server: 'edge', desktop: true })
  assert.match(desktop, /desktop_click/)
  assert.doesNotMatch(desktop, /terminal_run/)
  // Claude Code cuts the instructions of a tool server at 4,096 characters.
  assert.ok(desktop.length < 3000, String(desktop.length))
  assert.equal(ahead(''), '')
})

test('each provider is told once, by its own channel', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-told-'))
  const seen = []
  const ws = createWorkspace(root, {
    test: true,
    push() {},
    agentEndpoint(thread, turn, { instructions }) {
      seen.push({ served: instructions })
      return { url: 'http://localhost/mcp', headers: {}, close() {} }
    },
    provider: {
      start(o, sink) {
        const id = (o.index === 2 ? 'ses_' : '') + randomUUID()
        return {
          send({ prompt }) {
            Object.assign(seen.at(-1), { index: o.index, given: o.instructions, prompt })
            sink({ event: 'session', id })
            sink({ event: 'complete', step: 'Done' })
          },
          close() {}
        }
      }
    }
  })
  t.after(() => {
    ws.close()
    rmSync(root, { recursive: true, force: true })
  })
  for (const provider of [0, 1, 2, 4]) {
    const id = await ws.invoke('new')
    await ws.invoke('configure', { id, provider, access: 'plan' })
    await ws.invoke('send', { id, prompt: 'Draw a chart' })
    while (!seen.at(-1)?.given) await new Promise((resolve) => setTimeout(resolve, 5))
    const { served, given, prompt } = seen.at(-1)
    assert.equal(prompt, 'Draw a chart', 'nothing hides in the message')
    assert.match(given, /hwork-chart[^]*delegate_task/)
    assert.equal(served, provider === 2 ? given : '')
    assert.equal(await ws.invoke('instructions', { id }), given, 'the interface shows what was sent')
  }
})

/** Answers what the drivers ask, and reports each prompt it gets. */
const fake = String.raw`
const send = (x) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...x }) + '\n')
let turns = 0
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, type, params: p } = JSON.parse(line)
  if (type) {
    const data = { get_state: { sessionFile: process.cwd() + '/a.jsonl' }, get_commands: { commands: [{ name: 'hwork-access' }] } }[type] || {}
    send({ id, type: 'response', success: true, data })
    if (type === 'prompt') send({ type: 'agent_settled' })
    return
  }
  if (method === 'session/new') return send({ id, result: { sessionId: 's' } })
  if (method === 'thread/start') return send({ id, result: { thread: { id: 't' } } })
  if (method === 'session/prompt') {
    const used = [50000, 52000, 9000, 11000][turns++]
    send({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'usage_update', used, size: 100000 } } })
    return send({ id, result: { stopReason: 'end_turn' } })
  }
  if (id != null) send({ id, result: {} })
})
`
function drive(t, start, options) {
  const sent = []
  let args, settle
  const driver = start(
    {
      folder: process.cwd(),
      access: 'ask',
      instructions: 'RULES',
      launch(_, a, o) {
        args = a
        const child = spawn(process.execPath, ['-e', fake], o)
        const write = child.stdin.write.bind(child.stdin)
        child.stdin.write = (line) => {
          sent.push(JSON.parse(line))
          return write(line)
        }
        return child
      },
      ...options
    },
    (e) => e.event === 'complete' && settle(e)
  )
  t.after(driver.close)
  return {
    sent,
    args: () => args,
    async say(prompt) {
      const done = new Promise((resolve) => (settle = resolve))
      await driver.send({ prompt })
      assert.equal((await done).step, 'Done')
    }
  }
}

test('an ACP agent gets them with its first message and again after compacting', async (t) => {
  const { sent, say } = drive(t, acp, { index: 4 })
  for (const prompt of ['one', 'two', 'three', 'four']) await say(prompt)
  const texts = sent.filter((x) => x.method === 'session/prompt').map((x) => x.params.prompt[0].text)
  assert.deepEqual(texts, [ahead('RULES') + 'one', 'two', 'three', ahead('RULES') + 'four'])
  const served = drive(t, acp, { index: 2, endpoint: { url: 'http://127.0.0.1:1/mcp', headers: {} } })
  await served.say('one')
  assert.equal(served.sent.at(-1).params.prompt[0].text, 'one', 'OpenCode reads them from the tools')
})

test('Pi gets them with its first message, Codex and Claude when they start', async (t) => {
  const first = drive(t, pi, { index: 8 })
  await first.say('one')
  await first.say('two')
  assert.deepEqual(
    first.sent.filter((x) => x.type === 'prompt').map((x) => x.message),
    [ahead('RULES') + 'one', 'two']
  )
  const second = drive(t, codex, { index: 0 })
  void second.say('one').catch(() => {})
  while (!second.sent.some((x) => x.method === 'thread/start'))
    await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(
    second.sent.find((x) => x.method === 'thread/start').params.developerInstructions,
    'RULES'
  )
  const third = drive(t, claude, { index: 1 })
  assert.equal(third.args()[third.args().indexOf('--append-system-prompt') + 1], 'RULES')
  assert.ok(!drive(t, claude, { index: 1, instructions: '' }).args().includes('--append-system-prompt'))
})
