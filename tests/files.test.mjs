import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createFiles } from '../electron/files/index.cjs'

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-files-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
  const folder = path.join(root, 'project')
  fs.mkdirSync(folder)
  function write(relative, body) {
    const file = path.join(folder, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, body)
    return file
  }
  const service = createFiles()
  const call = (action, payload = {}) => service(action, { folder, ...payload })
  return { root, folder, write, call }
}

test('Files search ranks names, skips generated directories and refreshes', async (t) => {
  const { call, write } = fixture(t)
  write('src/delivery/RetryPolicy.ts', 'sample')
  write('src/delivery/RetryPolicy.test.ts', 'test')
  write('src/delivery/.env.development', 'secret')
  write('node_modules/RetryPolicy.ts', 'skip')
  write('docs/overview.md', 'sample')
  assert.ok((await call('list')).items.some((entry) => entry.name === 'src' && entry.directory))
  assert.equal((await call('list', { path: 'src/delivery' })).items.length, 3)
  const matches = (await call('search', { query: 'deli rpol' })).items
  assert.equal(matches.length, 2)
  assert.equal(matches[0].path, 'src/delivery/RetryPolicy.ts')
  assert.deepEqual(
    (await call('search', { query: 'RetryPolicy.ts' })).items.map((item) => item.path),
    ['src/delivery/RetryPolicy.ts', 'src/delivery/RetryPolicy.test.ts']
  )
  write('extra/RetryPolicy.ts', 'new')
  assert.equal((await call('search', { query: 'RetryPolicy.ts', refresh: true })).items.length, 3)
  await assert.rejects(call('search', { query: ' '.repeat(500) }))
})

test('Only saved snapshots with valid ranges can be attached', async (t) => {
  const { write, call } = fixture(t)
  const path = 'lines.txt'
  const file = write(path, '\ufefffirst\r\nsecond\r\nthird')
  const doc = await call('open', { path })
  assert.equal(doc.eol, 'CRLF')
  assert.equal(doc.bom, true)
  assert.equal(doc.text, 'first\nsecond\nthird')
  const range = { path, version: doc.version, start: 6, end: 13 }
  assert.equal(await call('selection', range), 'lines.txt · L2–2\nsecond\n')
  await assert.rejects(call('selection', { ...range, start: -1 }))
  await assert.rejects(call('selection', { ...range, end: 200 }))
  const next = await call('save', { path, version: doc.version, text: 'line1\nline2' })
  assert.equal(fs.readFileSync(file, 'utf8'), '\ufeffline1\r\nline2')
  await assert.rejects(call('selection', range), /changed/)
  await assert.rejects(call('save', { path, version: doc.version, text: 'stale' }), /changed/)
  fs.writeFileSync(file, '\ufeffline3\r\nline4')
  await assert.rejects(call('save', { path, version: next.version, text: 'old' }), /changed/)
  assert.equal(fs.readFileSync(file, 'utf8'), '\ufeffline3\r\nline4')
})

test('Path traversal, protected names, hard links and junctions fail closed', async (t) => {
  const { root, folder, write, call } = fixture(t)
  const outside = write('../outside/item.txt', 'keep')
  for (const file of [
    '../outside/item.txt',
    outside,
    '/etc/passwd',
    'C:/file',
    'folder\\foo',
    'a/../b',
    'file.txt:meta',
    '$bad/.git/HEAD',
    '..',
    'NUL.txt',
    'file.',
    'folder/.env',
    'id_rsa',
    'auth.key',
    'image.png'
  ]) {
    await assert.rejects(call('open', { path: file }))
  }
  fs.linkSync(outside, path.join(folder, 'linked.txt'))
  await assert.rejects(call('open', { path: 'linked.txt' }))
  const original = write('nested/item.txt', 'safe')
  const doc = await call('open', { path: 'nested/item.txt' })
  fs.unlinkSync(original)
  fs.rmdirSync(path.dirname(original))
  fs.symlinkSync(
    path.dirname(outside),
    path.dirname(original),
    process.platform === 'win32' ? 'junction' : 'dir'
  )
  await assert.rejects(call('open', { path: 'nested/item.txt' }))
  await assert.rejects(call('save', { path: 'nested/item.txt', version: doc.version, text: 'bad' }))
  await assert.rejects(call('list', { path: 'nested' }))
  assert.equal(fs.readFileSync(outside, 'utf8'), 'keep')
})

test('Unsafe and oversized contents cannot be opened or saved', async (t) => {
  const { write, call } = fixture(t)
  const file = write('sample.txt', 'safe')
  const doc = await call('open', { path: 'sample.txt' })
  for (const body of ['\0binary', 'a'.repeat(2097153)]) {
    write('unsafe.txt', body)
    await assert.rejects(call('open', { path: 'unsafe.txt' }))
    await assert.rejects(call('save', { path: 'sample.txt', version: doc.version, text: body }))
  }
  write('invalid.txt', Buffer.from([255]))
  await assert.rejects(call('open', { path: 'invalid.txt' }))
  assert.equal(fs.readFileSync(file, 'utf8'), 'safe')
})

test('Git ignores, watches, sensitive text and mutations', async (t) => {
  const { folder, write, call } = fixture(t)
  execFileSync('git', ['init', '-q'], { cwd: folder, windowsHide: true })
  write('.gitignore', 'ignoreme/\n*.tmp\n')
  write('ignoreme/secret.txt', 'demo')
  write('hidden.tmp', 'demo')
  assert.deepEqual(
    (await call('list')).items.map((x) => x.name),
    ['.gitignore']
  )
  assert.equal((await call('search', { query: 'secret' })).items.length, 0)
  const { promise, resolve } = Promise.withResolvers()
  const watcher = createFiles({ push: resolve })
  t.after(() => watcher.close())
  await watcher('watch', { folder })
  await call('create', { path: '.env', text: 'password="synthetic"' })
  await assert.rejects(call('create', { path: '.env' }))
  const doc = await call('open', { path: '.env' })
  assert.equal(doc.sensitive, true)
  const saved = await call('save', { path: '.env', version: doc.version, text: 'a'.repeat(2097152) })
  assert.equal(saved.text.length, 2097152)
  await call('rename', { path: '.env', to: 'demo.txt' })
  assert.deepEqual(await promise, { event: 'files', folder })
  await watcher('unwatch', { folder })
  await assert.rejects(call('rename', { path: 'demo.txt', to: '../escaped' }))
  await call('delete', { path: 'demo.txt' })
  assert.equal(fs.existsSync(path.join(folder, 'demo.txt')), false)
})

test('concurrent renames never replace a file', async (t) => {
  const { call, write, folder } = fixture(t)
  write('a.txt', 'a')
  write('b.txt', 'b')
  const results = await Promise.allSettled(
    ['a.txt', 'b.txt'].map((path) => call('rename', { path, to: 'c.txt' }))
  )
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
  const left = fs.readdirSync(folder).map((name) => fs.readFileSync(path.join(folder, name), 'utf8'))
  assert.deepEqual(left.sort(), ['a', 'b'])
})
