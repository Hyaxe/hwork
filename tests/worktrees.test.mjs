import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createGit } from '../electron/git/index.cjs'
import { patchLines } from '../src/lib/git/diff.ts'

async function repository(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-worktrees-'))
  const base = fs.realpathSync.native(dir)
  const folder = path.join(base, 'test repo')
  const saved = { ...process.env }
  t.after(() => {
    process.env = saved
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  })
  for (const key in process.env) if (key.startsWith('GIT_')) delete process.env[key]
  Object.assign(process.env, {
    HOME: base,
    USERPROFILE: base,
    GIT_CONFIG_GLOBAL: path.join(base, 'missing'),
    GIT_CONFIG_NOSYSTEM: '1'
  })
  fs.mkdirSync(folder)
  const file = path.join(folder, 'sample.txt')
  const host = { approve: async () => true, registrations: [] }
  const git = createGit(base, {
    confirm: (...args) => host.approve(...args),
    registerProject: (target) => host.registrations.push(target)
  })
  const call = (action, p = {}) => git(action, { folder, ...p })
  await call('init', { confirm: true })
  await call('saveProfile', {
    type: 'author',
    label: 'Test',
    name: 'Fixture',
    email: 'test@example.invalid'
  })
  async function commit(content) {
    fs.writeFileSync(file, content + '\n')
    await call('stage', { path: 'sample.txt' })
    await call('commit', { message: 'Fixture ' + content })
  }
  await commit('one')
  const { head } = await call('status')
  return { call, base, folder, head, file, host, commit }
}

test('worktrees keep uncommitted files, project choices and approvals separate', async (t) => {
  const { call, folder, head, file, host } = await repository(t)
  fs.writeFileSync(file, 'dirty\n')
  const spec = { head, branch: 'reviews/local' }
  host.approve = async () => false
  assert.equal(await call('addWorktree', spec), null)
  assert.equal((await call('worktrees')).length, 1)
  host.approve = async (_, detail) => detail.includes(head) && detail.includes(spec.branch)
  const created = await call('addWorktree', spec)
  assert.equal(path.dirname(created), path.dirname(folder))
  assert.equal(fs.readFileSync(file, 'utf8'), 'dirty\n')
  assert.equal(fs.readFileSync(path.join(created, 'sample.txt'), 'utf8').trim(), 'one')
  assert.equal((await call('status')).branch, 'main')
  assert.equal((await call('status', { folder: created })).branch, spec.branch)
  assert.deepEqual((await call('profiles', { folder: created })).choice, {})
  const entries = await call('worktrees')
  assert.equal(entries.length, 2)
  const other = entries.find((entry) => !entry.current)
  assert.equal(other.path, created)
  assert.equal(other.available, true)
  const fromChild = await call('worktrees', { folder: created })
  assert.equal(fromChild.find((entry) => entry.current).branch, spec.branch)
  await assert.rejects(call('openWorktree', { ...other, path: folder }), /unavailable/)
  await assert.rejects(call('openWorktree', { ...other, head: 'stale' }), /changed/)
  host.approve = async () => false
  assert.equal(await call('openWorktree', other), null)
  assert.deepEqual(host.registrations, [])
  host.approve = async (_, detail) => detail.includes(created)
  assert.equal(await call('openWorktree', other), created)
  assert.deepEqual(host.registrations, [created])
  await assert.rejects(call('addWorktree', { head, branch: '--force' }), /valid branch/)
  await assert.rejects(call('addWorktree', { head, branch: '@{-1}' }), /valid branch/)
  await assert.rejects(call('addWorktree', { head: 'stale', branch: 'next' }), /Refresh/)
  await assert.rejects(call('openWorktree', { ...other, path: path.dirname(folder) }), /unavailable/)
  assert.deepEqual(host.registrations, [created])
})

test('commit previews use selected local revisions and handle initial commits', async (t) => {
  const { call, head, commit } = await repository(t)
  await commit('two')
  const [latest, first] = await call('history')
  assert.equal(first[4], head)
  assert.match(await call('commitDiff', { commit: first[4] }), /\+one/)
  const patch = await call('commitDiff', { commit: latest[4] })
  assert.match(patch, /-one/)
  assert.match(patch, /\+two/)
  await assert.rejects(call('commitDiff', { commit: '--all' }), /recent commit/)
})

test('worktree operations recheck approved targets before writing or registering', async (t) => {
  const { base, folder, head, host, call } = await repository(t)
  const spec = { branch: 'separate', head }
  await assert.rejects(
    createGit(base)('addWorktree', { ...spec, folder }),
    /confirmation is unavailable/
  )
  host.approve = async (_, detail) => {
    const destination = detail
      .split('\n')
      .find((line) => line.startsWith('Folder: '))
      .slice(8)
    assert.equal(path.dirname(destination), base)
    fs.mkdirSync(destination)
    return true
  }
  await assert.rejects(call('addWorktree', spec), /already exists/)
  assert.deepEqual((await call('refs')).branches, ['main'])
  host.approve = async () => true
  const created = await call('addWorktree', spec)
  const entry = (await call('worktrees')).find((e) => e.path === created)
  host.approve = async () => {
    await call('branch', { folder: created, branch: 'another' })
    return true
  }
  await assert.rejects(call('openWorktree', entry), /changed/)
  assert.deepEqual(host.registrations, [])
})

test('patch rows retain both line numbers across files and exclude headers from totals', () => {
  const data = patchLines(
    [
      'diff --git a/file b/file',
      '--- a/file',
      '+++ b/file',
      '@@ -10,2 +20,2 @@ function',
      ' keep',
      '--- old',
      '+++ new',
      '\\ No newline at end of file',
      'diff --git a/next b/next',
      '--- /dev/null',
      '+++ b/next',
      '@@ -0,0 +1 @@',
      '+fresh'
    ].join('\n')
  )
  assert.equal(data.added, 2)
  assert.equal(data.removed, 1)
  assert.deepEqual(data.rows[4], { kind: 'context', body: ' keep', old: 10, next: 20 })
  assert.equal(data.rows[5].old, 11)
  assert.equal(data.rows[6].next, 21)
  assert.equal(data.rows.at(-1).next, 1)
})

test('bulk changes, hunk boundaries, identity, profiles and worktree removal', async (t) => {
  const { folder, file, call, head, base } = await repository(t)
  const name = 'sample.txt'
  const write = (key, data) => fs.writeFileSync(path.join(folder, key), data)
  write(name, 'two\n')
  write('new thing', '1\n2')
  write('bin', Buffer.from([0, 1]))
  const paths = ['new thing', 'bin']
  const rows = async () => Object.fromEntries((await call('status')).changes.map((x) => [x.path, x]))
  let data = await rows()
  assert.equal(data.bin.added, null)
  assert.equal(data['new thing'].added, 2)
  assert.equal(data[name].removed, 1)
  const newPatch = await call('diff', { path: 'new thing' })
  await call('applyHunk', { path: 'new thing', target: 'stage', patch: newPatch })
  await call('applyHunk', { path: 'new thing', target: 'unstage', patch: newPatch })
  await call('stage', { paths })
  data = await rows()
  assert.equal(data.bin.stagedAdded, null)
  assert.equal(data['new thing'].stagedAdded, 2)
  await call('unstage', { paths })
  await call('discard', { paths })
  const patch = await call('diff', { path: name, context: 0 })
  const apply = (target, body = patch) => call('applyHunk', { target, path: name, patch: body })
  for (const bad of [
    patch.replace('a/sample', 'a/../sample'),
    patch.replace('+++ b/sample', '+++ b/other'),
    patch + patch
  ])
    await assert.rejects(apply('stage', bad))
  await apply('stage')
  assert.equal((await rows())[name].stagedAdded, 1)
  await apply('unstage')
  await apply('discard')
  assert.equal(fs.readFileSync(file, 'utf8').trim(), 'one')
  write(name, 'staged\n')
  await call('stage', { paths: [name] })
  write(name, 'other\n')
  await call('discard', { paths: [name] })
  assert.equal(fs.readFileSync(file, 'utf8').trim(), 'staged')
  assert.deepEqual(await call('identity'), { name: '', email: '' })
  const git = createGit(base, {
    ui: {
      pick: async (opts) => {
        assert.equal(opts.kind, 'file')
        return file
      }
    }
  })
  const profile = { folder, type: 'account', kind: 'ssh', host: 'example.invalid', label: 'demo' }
  await git('saveProfile', profile)
  const id = (await git('profiles', { folder })).choice.account
  await git('saveProfile', { ...profile, id, label: 'updated' })
  const result = (await git('profiles', { folder })).profiles.filter((x) => x.id === id)
  assert.equal(result.length, 1)
  assert.equal(result[0].label, 'updated')
  assert.equal(result[0].key, undefined)
  const other = await call('addWorktree', { head, branch: 'remove-test' })
  const spec = { path: other, head, confirm: true }
  await assert.rejects(call('removeWorktree', { ...spec, path: folder }))
  fs.writeFileSync(path.join(other, name), 'dirty')
  await assert.rejects(call('removeWorktree', spec))
  fs.writeFileSync(path.join(other, name), 'one\n')
  await call('removeWorktree', spec)
  assert.equal(fs.existsSync(other), false)
})

test('a conflicted file reads as one column of added and removed lines', async () => {
  const { parseDiff } = await import('../src/lib/git/diff.ts')
  const [file] = parseDiff(
    'diff --cc notes.md\nindex 1,2..0\n--- a/notes.md\n+++ b/notes.md\n@@@ -1,2 -1,2 +1,3 @@@\n  # Title\n- mine\n -theirs\n++both\n++more\n'
  )
  assert.equal(file.path, 'notes.md')
  assert.equal(file.hunks.length, 1)
  assert.deepEqual([file.added, file.removed], [2, 2])
})
test('a hunk only changes the lines that were reviewed', async (t) => {
  const { call, file, commit } = await repository(t)
  const { parseDiff } = await import('../src/lib/git/diff.ts')
  const block = ['{', ' a', ' b', 'value', ' c', ' d', '}']
  const read = () => fs.readFileSync(file, 'utf8').trimEnd().split('\n')
  const hunks = async (p = {}) =>
    parseDiff(await call('diff', { path: 'sample.txt', ...p }), 'sample.txt')[0].hunks
  const apply = (hunk, target) => call('applyHunk', { path: 'sample.txt', target, patch: hunk.patch })
  const pad = Array.from({ length: 12 }, (_, i) => 'pad ' + i)
  await commit([...pad, ...block, ...block].join('\n'))
  const edited = [...block]
  edited[3] = 'edited'
  const added = Array.from({ length: 7 }, (_, i) => 'new ' + i)
  fs.writeFileSync(file, [...added, ...pad, ...edited, ...block, ''].join('\n'))
  await apply((await hunks())[1], 'stage')
  assert.deepEqual(
    (await hunks({ staged: true })).map((h) => h.oldStart),
    [13]
  )
  const rest = await hunks()
  assert.equal(rest.length, 1)
  await apply((await hunks({ staged: true }))[0], 'unstage')
  assert.equal((await call('status')).changes[0].index, '.')
  const stale = (await hunks())[1]
  const other = [...block]
  other[3] = 'elsewhere'
  const changed = [...added, ...pad, ...other, ...edited]
  fs.writeFileSync(file, [...changed, ''].join('\n'))
  await assert.rejects(apply(stale, 'discard'), /changed/)
  assert.deepEqual(read(), changed)
  await apply((await hunks())[0], 'discard')
  assert.deepEqual(read(), [...pad, ...other, ...edited])
})
test('CRLF hunks stage, unstage and discard without touching line endings', async (t) => {
  const { call, folder } = await repository(t)
  const { parseDiff } = await import('../src/lib/git/diff.ts')
  fs.writeFileSync(path.join(folder, '.gitattributes'), '*.txt -text\n')
  const target = path.join(folder, 'windows.txt')
  const name = { path: 'windows.txt' }
  fs.writeFileSync(target, 'one\r\n\r\nthree\r\n')
  const hunk = async (p = {}) => parseDiff(await call('diff', { ...name, ...p }), name.path)[0].hunks[0]
  const apply = async (to, side) =>
    call('applyHunk', { ...name, target: to, patch: (await hunk(side)).patch })
  assert.equal((await hunk()).lines[0].text, 'one')
  await apply('stage')
  await apply('unstage', { staged: true })
  await call('stage', { paths: ['windows.txt', '.gitattributes'] })
  await call('commit', { message: 'Windows' })
  fs.writeFileSync(target, 'one\r\n\r\nTHREE\r\n')
  await apply('stage')
  await apply('unstage', { staged: true })
  await apply('discard')
  assert.equal(fs.readFileSync(target, 'utf8'), 'one\r\n\r\nthree\r\n')
})
test('discard refuses a file that changed after the review', async (t) => {
  const { call, file, folder } = await repository(t)
  const { execFileSync } = await import('node:child_process')
  fs.writeFileSync(file, 'edited\n')
  const [item] = (await call('status')).changes
  const expected = [{ path: item.path, code: item.work, stamp: item.stamp }]
  const discard = (expected) => call('discard', { paths: ['sample.txt'], expected })
  execFileSync('git', ['rm', '--cached', '-q', '-f', 'sample.txt'], { cwd: folder })
  fs.writeFileSync(file, 'replacement content\n')
  await assert.rejects(discard(expected), /changed/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'replacement content\n')
  const { changes } = await call('status')
  assert.equal(changes.length, 1)
  assert.deepEqual(
    [changes[0].index, changes[0].work, changes[0].stagedRemoved, changes[0].added],
    ['D', '?', 1, 1]
  )
  await call('unstage', { paths: ['sample.txt'] })
  const [again] = (await call('status')).changes
  assert.equal(again.work, 'M')
  await discard([{ path: again.path, code: again.work, stamp: again.stamp }])
  assert.equal(fs.readFileSync(file, 'utf8').trim(), 'one')
})
test('a commit names the reviewed author and history keeps unusual names', async (t) => {
  const { call, folder } = await repository(t)
  const { splitPatch } = await import('../src/lib/git/diff.ts')
  const name = 'café file.txt'
  fs.writeFileSync(path.join(folder, name), 'x\n')
  await call('stage', { paths: [name] })
  const { choice, profiles } = await call('profiles')
  const { id, email } = profiles.find((p) => p.id === choice.author)
  const commit = (author) => call('commit', { message: 'Add', author })
  await assert.rejects(commit({ id, name: 'Someone', email }), /author changed/)
  await assert.rejects(commit({ id: '', name: 'Fixture', email }), /author changed/)
  await commit({ id, name: 'Fixture', email })
  const [row] = await call('history')
  assert.equal(splitPatch(await call('commitDiff', { commit: row[4] }))[0].path, name)
  const quoted = 'diff --git "a/caf\\303\\251 \\"x\\".txt" "b/caf\\303\\251 \\"x\\".txt"\n'
  const patch = quoted + '--- /dev/null\n+++ "b/caf\\303\\251 \\"x\\".txt"\n@@ -0,0 +1 @@\n+x\n'
  assert.equal(splitPatch(patch)[0].path, 'café "x".txt')
})
