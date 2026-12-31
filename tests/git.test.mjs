import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { createGit } from '../electron/git/index.cjs'

test('Temporary Git workspaces keep actions and identities local', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-git-'))
  const folder = path.join(root, 'repo')
  const saved = { ...process.env }
  t.after(() => {
    process.env = saved
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  for (const key in process.env) if (key.startsWith('GIT_')) delete process.env[key]
  Object.assign(process.env, {
    HOME: root,
    USERPROFILE: root,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(root, 'missing')
  })
  fs.mkdirSync(folder)
  const run = (...args) =>
    execFileSync('git', args, { cwd: folder, encoding: 'utf8', windowsHide: true }).trim()
  const api = createGit(root)
  const call = (action, data = {}) => api(action, { folder, ...data })
  assert.equal((await call('status')).repository, false)
  await assert.rejects(call('init'))
  await call('init', { confirm: true })
  assert.equal((await call('status')).branch, 'main')
  await call('saveProfile', {
    type: 'author',
    name: 'Demo User',
    label: 'Local',
    email: 'demo@example.invalid'
  })
  await call('saveProfile', {
    type: 'account',
    kind: 'https',
    host: 'example.invalid',
    login: 'first',
    label: 'Demo'
  })
  await call('saveProfile', {
    type: 'account',
    kind: 'https',
    host: 'work.invalid',
    login: 'second',
    label: 'Work'
  })
  const { profiles, choice } = await createGit(root)('profiles', { folder })
  assert.equal(profiles.length, 3)
  assert.equal(choice.account, profiles[2].id)
  const file = '-file with space.txt'
  fs.writeFileSync(path.join(folder, file), 'new content\n')
  await assert.rejects(call('stage', { path: '../outside' }))
  assert.match(await call('diff', { path: file }), /new content/)
  await call('stage', { path: file })
  assert.equal((await call('status')).changes[0].index, 'A')
  await call('unstage', { path: file })
  assert.equal((await call('status')).changes[0].work, '?')
  await call('stage', { path: file })
  await call('commit', { message: 'Add sample' })
  assert.equal(run('log', '-1', '--format=%an <%ae>'), 'Demo User <demo@example.invalid>')
  assert.equal(fs.existsSync(process.env.GIT_CONFIG_GLOBAL), false)
  assert.equal((await call('history'))[0][3], 'Add sample')
  await assert.rejects(call('branch', { branch: '--force' }))
  await call('branch', { branch: 'feature/new' })
  assert.equal((await call('status')).branch, 'feature/new')
  await call('switch', { branch: 'main' })
  fs.appendFileSync(path.join(folder, file), 'added\n')
  assert.match(await call('diff', { path: file }), /\+added/)
  await call('stage', { path: file })
  assert.match(await call('diff', { path: file, staged: true }), /\+added/)
  await assert.rejects(
    call('addRemote', { remote: 'origin', url: 'https://embedded:secret@example.invalid/repo.git' })
  )
  await assert.rejects(call('addRemote', { remote: 'origin', url: 'file:///fixture.git' }))
  await call('addRemote', { remote: 'origin', url: 'https://example.invalid/fixture/repo.git' })
  const { remotes, branches } = await call('refs')
  assert.ok(branches.includes('main'))
  const s = await call('status')
  const request = {
    branch: s.branch,
    head: s.head,
    remote: 'origin',
    kind: 'https',
    account: choice.account,
    destination: remotes[0].fetch.destination
  }
  await assert.rejects(call('fetch', request), /matching account/)
  await call('choose', { type: 'account', id: profiles[1].id })
  await assert.rejects(call('push', request), /account changed/)
  request.account = profiles[1].id
  await assert.rejects(call('push', request), /Confirm/)
  await assert.rejects(call('pull', { ...request, head: 'stale' }), /branch changed/)
  await assert.rejects(call('fetch', { ...request, destination: 'elsewhere' }), /remote changed/)
  run('remote', 'set-url', 'origin', 'https://embedded:secret@example.invalid/repo.git')
  assert.equal((await call('refs')).remotes[0].fetch, null)
  await assert.rejects(call('fetch', request), /credentials/)
  await call('removeProfile', { id: choice.author, type: 'author', confirm: true })
  await assert.rejects(call('commit', { message: 'missing author' }), /author/)
  await assert.rejects(call('unsupported'))
})

test('Profiles are managed without a project and never select themselves', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-git-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 }))
  const folder = path.join(root, 'repo')
  fs.mkdirSync(folder)
  let key = null
  const api = createGit(root, { ui: { pick: async () => key } })
  await api('init', { folder, confirm: true })
  const author = { type: 'author', name: 'Demo User', label: 'Local', email: 'demo@example.invalid' }
  const { id } = await api('saveProfile', author)
  assert.deepEqual(await api('profiles', { folder }), { profiles: [{ id, ...author }], choice: {} })
  assert.deepEqual(await api('profiles'), { profiles: [{ id, ...author }] })
  assert.deepEqual(await api('saveProfile', { ...author, id, name: 'Renamed' }), { id })
  assert.equal((await api('profiles')).profiles[0].name, 'Renamed')
  await assert.rejects(api('saveProfile', { ...author, email: 'wrong' }), /email/)
  const ssh = { type: 'account', kind: 'ssh', label: 'Key', host: 'example.invalid' }
  assert.equal(await api('saveProfile', ssh), false)
  key = path.join(root, 'key')
  fs.writeFileSync(key, 'synthetic')
  await api('saveProfile', ssh)
  assert.equal(JSON.stringify(await api('profiles')).includes(JSON.stringify(key)), false)
  await api('choose', { folder, type: 'author', id })
  await assert.rejects(api('removeProfile', { id, type: 'author' }), /Confirm/)
  await api('removeProfile', { id, type: 'author', confirm: true })
  const after = await createGit(root)('profiles', { folder })
  assert.equal(after.profiles.length, 1)
  assert.deepEqual(after.choice, {})
  await assert.rejects(api('status'), /project/)
})
