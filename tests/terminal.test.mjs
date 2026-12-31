import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { createTerminal } from '../electron/terminal.cjs'

function fixture(t, real = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-shell-'))
  const project = fs.realpathSync.native(root)
  const allowed = new Set([project])
  const shells = []
  const frames = []
  const host = { frames, confirm: async () => true }
  const dispatch = createTerminal({
    push: (frame) => frames.push(frame),
    checkFolder(folder) {
      if (!allowed.has(folder)) throw new Error('Unregistered')
    },
    confirm: (...args) => host.confirm(...args),
    spawn: real
      ? undefined
      : () => {
          const pty = {
            writes: [],
            onData(fn) {
              this.emit = fn
            },
            onExit(fn) {
              this.exit = fn
            },
            resize(cols, rows) {
              this.size = [cols, rows]
            },
            write(text) {
              this.writes.push(text)
            },
            kill() {
              this.killed = true
            }
          }
          shells.push(pty)
          return pty
        }
  })
  const call = (action, p = {}) => dispatch(action, { folder: project, ...p })
  const start = (p = {}) => call('start', { shell: 'cmd', cols: 100, rows: 30, ...p })
  t.after(async () => {
    dispatch.close()
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
  })
  return { allowed, host, shells, project, call, start, dispatch }
}

test('starting a shell requires an explicit scoped decision and a fixed shell', async (t) => {
  const { call, allowed, host, shells, project, start } = fixture(t)
  assert.equal(await call('attach'), null)
  await assert.rejects(start({ folder: 'C:/unknown' }), /Unregistered/)
  await assert.rejects(start({ shell: 'other.exe' }), /supported shell/)
  await assert.rejects(start({ shell: 'constructor' }), /supported shell/)
  await assert.rejects(start({ cols: 9999 }), /dimensions/)
  host.confirm = async () => false
  assert.equal(await start(), null)
  host.confirm = async (_title, detail) => {
    assert.ok(detail.includes(project))
    allowed.delete(project)
    return true
  }
  await assert.rejects(start(), /Unregistered/)
  assert.equal(shells.length, 0)
})

test('reopening a terminal restores bounded output without relaunching or replaying commands', async (t) => {
  const { call, start, shells, project, allowed } = fixture(t)
  const { id } = await start()
  await assert.rejects(start(), /already running/)
  const [pty] = shells
  pty.emit('echo ')
  pty.emit('ready')
  const first = await call('attach')
  assert.equal(first.id, id)
  assert.equal(first.output, 'echo ready')
  assert.equal(shells.length, 1)
  assert.deepEqual(pty.writes, [])
  pty.emit(' more')
  assert.equal((await call('poll', { id, cursor: first.cursor })).output, ' more')
  pty.emit('x'.repeat(400000))
  const limited = await call('poll', { id, cursor: first.cursor })
  assert.equal(limited.reset, true)
  assert.equal(limited.output.length, 256 * 1024)
  await call('input', { id, text: 'hello' })
  await call('interrupt', { id })
  assert.deepEqual(pty.writes, ['hello', '\x03'])
  await call('resize', { id, cols: 84, rows: 18 })
  assert.deepEqual(pty.size, [84, 18])
  await assert.rejects(call('input', { id, text: 'x'.repeat(65537) }), /characters/)
  await assert.rejects(call('poll', { id, cursor: -1 }), /cursor/)
  await assert.rejects(call('stop', { id: 'unknown' }), /session/)
  await call('stop', { id })
  assert.ok(pty.killed)
  assert.equal(await call('attach'), null)
  const later = await start()
  await assert.rejects(call('input', { id, text: 'late' }), /session/)
  assert.notEqual(id, later.id)
  allowed.delete(project)
  await assert.rejects(call('poll', { id: later.id }), /Unregistered/)
  assert.ok(shells[1].killed)
})

test('exit status survives panel closure and shutdown refuses pending starts', async (t) => {
  const { call, start, shells, dispatch, host } = fixture(t)
  const { id } = await start()
  shells[0].emit('done')
  shells[0].exit({ exitCode: 8 })
  const final = await call('attach')
  assert.equal(final.running, false)
  assert.equal(final.output, 'done')
  assert.equal(final.exitCode, 8)
  await assert.rejects(call('input', { id, text: 'late' }), /exited/)
  host.confirm = async () => {
    dispatch.close()
    return true
  }
  await assert.rejects(start(), /closed/)
  assert.equal(shells.length, 1)
})

test(
  'Windows ConPTY starts Command Prompt in a disposable project and supports live input and stop',
  { skip: process.platform !== 'win32', timeout: 25000 },
  async (t) => {
    const { project, call, start, dispatch } = fixture(t, true)
    const previous = process.env
    process.env = {
      ELECTRON_RUN_AS_NODE: '1',
      SystemRoot: previous.SystemRoot,
      ComSpec: previous.ComSpec,
      PATH: path.join(previous.SystemRoot, 'System32'),
      USERPROFILE: project,
      HOME: project,
      LOCALAPPDATA: project,
      APPDATA: project,
      TEMP: project,
      TMP: project
    }
    try {
      const { id } = await start()
      async function waitFor(id, match) {
        for (let i = 0; i < 140; i++) {
          const data = await call('poll', { id, cursor: 0 })
          if (match(data)) return data
          await wait(50)
        }
        throw new Error('The fixture terminal did not respond.')
      }
      await waitFor(id, (s) => s.output.toLowerCase().includes(project.toLowerCase()))
      await call('resize', { id, cols: 88, rows: 22 })
      await call('input', { id, text: 'set /a 111+222\r' })
      await waitFor(id, (s) => s.output.includes('333'))
      await call('input', { id, text: 'exit 7\r' })
      const result = await waitFor(id, (s) => !s.running)
      assert.equal(result.exitCode, 7)
      const second = await start()
      await waitFor(second.id, (s) => s.output.includes('>'))
      await call('stop', { id: second.id })
      assert.equal(await call('attach'), null)
    } finally {
      dispatch.close()
      process.env = previous
    }
  }
)
test('open, stream, resize and reattach multiple sessions by ID', async (t) => {
  const { call, dispatch, host, shells } = fixture(t)
  host.confirm = () => assert.fail('unexpected confirmation')
  const open = () => call('open', { shell: 'cmd', cols: 80, rows: 24 })
  const a = await open(),
    b = await open()
  assert.notEqual(a.id, b.id)
  assert.equal((await call('list')).length, 2)
  const [one, two] = shells
  let paused = false
  one.pause = () => {
    paused = true
  }
  one.resume = () => {
    paused = false
  }
  one.emit('\x1b]0;Sample\x07' + 'a'.repeat(65536))
  assert.equal(paused, true)
  await wait(50)
  assert.equal(paused, false)
  assert.ok(host.frames.some((f) => f.event === 'term' && f.id === a.id && f.data.endsWith('aaaa')))
  assert.equal((await dispatch('attach', { id: a.id })).title, 'Sample')
  await dispatch('resize', { id: b.id, cols: 90, rows: 20 })
  assert.deepEqual(two.size, [90, 20])
  two.emit('done')
  two.exit({ exitCode: 3 })
  assert.equal(host.frames.at(-1).exitCode, 3)
  assert.equal((await dispatch('attach', { id: b.id })).output, 'done')
  await dispatch('close', { id: a.id })
  assert.deepEqual(host.frames.at(-1), { event: 'term', id: a.id, closed: true })
  assert.equal(one.killed, true)
  assert.equal((await call('list')).length, 1)
})
