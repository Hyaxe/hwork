import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)

const windows = { skip: process.platform !== 'win32' }

/** Lays out npm installs of Codex, one folder per version. The executables are never started. */
function setup(t, versions) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-discovery-')))
  const install = (dir, version) => {
    const target = (process.arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc'
    const pkg = path.join(root, dir, 'node_modules', '@openai', 'codex-win32-' + process.arch)
    const bin = path.join(pkg, 'vendor', target, 'bin')
    fs.mkdirSync(bin, { recursive: true })
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version }))
    fs.writeFileSync(path.join(bin, 'codex.exe'), 'inert')
    return path.join(bin, 'codex.exe')
  }
  const files = Object.entries(versions).map(([dir, version]) => install(dir, version))
  const before = { ...process.env }
  Object.assign(process.env, {
    PATH: Object.keys(versions)
      .filter((dir) => !dir.startsWith('fnm'))
      .map((dir) => path.join(root, dir))
      .join(path.delimiter),
    APPDATA: root,
    USERPROFILE: root
  })
  delete process.env.FNM_DIR
  delete require.cache[require.resolve('../electron/provider.cjs')]
  t.after(() => {
    Object.assign(process.env, before)
    delete require.cache[require.resolve('../electron/provider.cjs')]
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { root, files, ...require('../electron/provider.cjs') }
}

test('the newest CLI wins over the first one in PATH', windows, (t) => {
  const { files, discover } = setup(t, { old: '0.99.0-win32-x64', new: '0.180.0-win32-x64' })
  assert.equal(discover(0), files[1])
})

test('a version manager is found without the PATH of a shell', windows, (t) => {
  const { files, discover } = setup(t, { old: '0.154.0', 'fnm/aliases/default': '0.180.0' })
  assert.equal(discover(0), files[1])
})

test('a detected path follows updates and a chosen file does not', windows, (t) => {
  const { root, files, resolve } = setup(t, { old: '0.154.0', new: '0.180.0' })
  assert.equal(resolve(0, files[0], false), files[1])
  assert.equal(resolve(0, files[0], true), files[0])
  assert.equal(resolve(0, path.join(root, 'gone.exe'), false), files[1])
  const own = path.join(root, 'own.exe')
  fs.writeFileSync(own, 'inert')
  assert.equal(resolve(0, own, false), own)
  assert.equal(resolve(0, '', false), '')
})

test('Windows discovers a local Pi npm entry point without executing a command shim', windows, (t) => {
  const { root, discover, invocation } = setup(t, { bin: '1.0.0' })
  const base = path.join(root, 'bin', 'node_modules', '@earendil-works', 'pi-coding-agent')
  fs.mkdirSync(base, { recursive: true })
  fs.writeFileSync(
    path.join(base, 'package.json'),
    JSON.stringify({ name: '@earendil-works/pi-coding-agent', bin: { pi: 'cli.js' } })
  )
  const file = path.join(base, 'cli.js')
  fs.writeFileSync(file, 'inert')
  assert.equal(discover(8), file)
  const call = invocation(file, ['--mode', 'rpc'])
  assert.equal(call.command, process.execPath)
  assert.deepEqual(call.args, [file, '--mode', 'rpc'])
  assert.equal(discover(6), '')
})
