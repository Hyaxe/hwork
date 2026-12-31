import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { behind, createUpdates, plan } from '../electron/providers/updates.cjs'
import { pool } from '../electron/providers/pool.cjs'

const windows = { skip: process.platform !== 'win32' }
const until = async (check) => {
  for (let i = 0; i < 400 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
  assert.ok(check(), 'Timed out')
}
function folder(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hwork updates-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}
function write(root, ...names) {
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), 'inert')
  }
}
/** Two synthetic providers. No process starts and nothing reaches the network. */
function setup(t, { install, on = true, versions = ['1.0.0', '2.0.0'] } = {}) {
  const log = { looks: 0, released: [], pushes: [], running: 0, installs: 0 }
  const catalog = async () => {
    log.looks++
    return versions.map((version, index) => ({ index, installed: true, version, path: 'fixture' }))
  }
  const updates = createUpdates({
    root: folder(t),
    catalog,
    refresh: catalog,
    running: (index) => (index === 0 ? log.running : 0),
    release: (index) => log.released.push(index),
    enabled: () => on,
    changed: (value) => log.pushes.push(value),
    pause: 5,
    system: {
      plan: (index) => ({ latest: () => '2.0.0', command: 'synthetic', run: { index } }),
      async install({ index }) {
        log.installs++
        const result = await install?.()
        if (!result) versions[index] = '2.0.0'
        return result ?? { code: 0, output: '' }
      }
    }
  })
  t.after(updates.close)
  const row = () => log.pushes.at(-1)?.rows.find((item) => item.provider === 0)
  return { updates, log, row }
}

test('versions compare by number and a release follows its prereleases', () => {
  assert.ok(behind('0.99.0', '0.180.0'))
  assert.ok(behind('1.2.3-beta.1', '1.2.3'))
  assert.ok(!behind('1.2.3', '1.2.3'))
  assert.ok(!behind('1.2.4', '1.2.3'))
  assert.ok(!behind('1.2.3', '1.2.3-beta.1'))
})

test('a global npm install is updated in its own prefix without a shell', windows, (t) => {
  const root = folder(t)
  const exe = 'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/codex.exe'
  write(root, exe, 'node.exe', 'node_modules/npm/bin/npm-cli.js')
  // A project has the package but no launcher beside node_modules.
  assert.equal(plan(0, path.join(root, exe), 'codex').run, undefined)
  write(root, 'codex.cmd')
  const { run, command } = plan(0, path.join(root, exe), 'codex')
  assert.equal(run.file, path.join(root, 'node.exe'))
  assert.equal(run.args[0], path.join(root, 'node_modules', 'npm', 'bin', 'npm-cli.js'))
  assert.equal(run.args[run.args.indexOf('--prefix') + 1], root)
  assert.equal(run.args.at(-1), '@openai/codex@latest')
  assert.ok(command.includes("'" + root + "'"))
  assert.ok(!Object.keys(run.env).some((key) => /^npm_(lifecycle|config_prefix)/i.test(key)))
})

test('each installer gets its own command and unknown ones stay manual', windows, () => {
  const claude = plan(1, 'C:\\Users\\me\\.local\\bin\\claude.exe', 'claude')
  assert.deepEqual(
    [claude.run.file, claude.run.args],
    ['C:\\Users\\me\\.local\\bin\\claude.exe', ['update']]
  )
  const codex = plan(0, 'C:\\Users\\me\\.codex\\packages\\standalone\\current\\bin\\codex.exe', 'codex')
  assert.equal(codex.run.env.CODEX_HOME, 'C:\\Users\\me\\.codex')
  const winget = plan(
    1,
    'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe',
    'claude'
  )
  assert.equal(winget.run, undefined)
  assert.match(winget.command, /^winget upgrade/)
  assert.equal(plan(1, 'D:\\tools\\claude.exe', 'claude').run, undefined)
  assert.equal(plan(7, 'D:\\tools\\kiro-cli.exe', 'kiro-cli'), null)
})

test('an update waits for replies, holds new ones and verifies the version', async (t) => {
  let finish
  const { updates, log, row } = setup(t, { install: () => new Promise((r) => (finish = r)) })
  const first = await updates.invoke({ op: 'check' })
  assert.deepEqual(
    first.rows.map((item) => item.behind),
    [true, false]
  )
  await updates.invoke({ op: 'check' })
  assert.equal(log.looks, 1)
  await assert.rejects(updates.invoke({ op: 'start', provider: 1 }), /no update/)
  log.running = 2
  await updates.invoke({ op: 'start', provider: 0 })
  await assert.rejects(updates.invoke({ op: 'start', provider: 0 }), /already running/)
  await until(() => row().state.phase === 'waiting')
  assert.equal(row().state.replies, 2)
  assert.equal(updates.gate(0), undefined)
  assert.equal(log.installs, 0)
  log.running = 0
  await until(() => finish)
  assert.deepEqual(log.released, [0])
  assert.ok(updates.gate(0))
  await assert.rejects(updates.invoke({ op: 'cancel', provider: 0 }), /has to finish/)
  finish()
  await until(() => row().state.phase === 'done')
  await until(() => !updates.gate(0))
  assert.equal(row().current, '2.0.0')
  assert.equal(row().behind, false)
})

test('a provider that waits for a reply does not hold back another one', async (t) => {
  const { updates, log } = setup(t, { versions: ['1.0.0', '1.0.0'] })
  await updates.invoke({ op: 'check' })
  log.running = 1
  await updates.invoke({ op: 'start', provider: 0 })
  await updates.invoke({ op: 'start', provider: 1 })
  const phase = (index) => log.pushes.at(-1).rows[index].state.phase
  await until(() => phase(1) === 'done')
  assert.equal(phase(0), 'waiting')
  log.running = 0
  await until(() => phase(0) === 'done')
})

test('a waiting update can be cancelled and started again', async (t) => {
  const { updates, log, row } = setup(t)
  await updates.invoke({ op: 'check' })
  log.running = 1
  await updates.invoke({ op: 'start', provider: 0 })
  await until(() => row().state?.phase === 'waiting')
  await updates.invoke({ op: 'cancel', provider: 0 })
  assert.equal(row().state, null)
  log.running = 0
  await updates.invoke({ op: 'start', provider: 0 })
  await until(() => row().state?.phase === 'done')
  assert.equal(log.installs, 1)
})

test('failures say what to do, hide credentials and can be repeated', async (t) => {
  const results = [
    { code: 1, output: 'npm error code EBUSY\nnpm error rename' },
    { code: 1, output: 'npm error 401 https://me:synthetic-only@example.test/ token=synthetic-only' },
    { code: 0, output: '' }
  ]
  const { updates, row } = setup(t, { install: () => results.shift() })
  await updates.invoke({ op: 'check' })
  const expected = [/Close other programs/, /code 1.*401/, /still reports 1\.0\.0/]
  for (const pattern of expected) {
    await updates.invoke({ op: 'start', provider: 0 })
    await until(() => row().state?.phase === 'failed')
    assert.match(row().state.error, pattern)
    assert.doesNotMatch(row().state.error, /synthetic-only/)
    await until(() => !updates.gate(0))
  }
})

test('nothing is looked up while checks are off, unless asked', async (t) => {
  const { updates, log } = setup(t, { on: false })
  await updates.invoke({ op: 'check' })
  assert.equal(log.looks, 0)
})

test('a reply sent during an update starts once it ends', async () => {
  let open
  let started = 0
  const events = []
  const provider = {
    start: (_, emit) => {
      started++
      return { send: async () => emit({ event: 'complete' }), interrupt() {}, close() {} }
    }
  }
  const gate = new Promise((resolve) => (open = resolve))
  const { finished } = pool({ provider }, (index) => index === 1 && gate).run(
    { thread: 'one', index: 1, turn: 'turn', prompt: 'Hello' },
    (e) => events.push(e)
  )
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(started, 0)
  assert.match(events[0].item.text, /update of Claude/)
  open()
  assert.equal((await finished).step, 'Done')
  assert.equal(started, 1)
})
