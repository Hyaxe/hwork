import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { createRelease } from '../electron/release.cjs'
import { feed } from '../scripts/installer.cjs'

function setup(t, { found = true } = {}) {
  const updater = new EventEmitter()
  const seen = { checks: 0, installs: 0, events: [] }
  const world = { found, replies: 0, seen, updater, download: Promise.withResolvers() }
  updater.checkForUpdates = async () => {
    seen.checks++
    if (world.failure) throw world.failure
    return { isUpdateAvailable: world.found, updateInfo: { version: '9.0.0' } }
  }
  updater.downloadUpdate = () => world.download.promise
  const release = createRelease({
    source: { updater, install: async () => (seen.installs++, world.install?.()) },
    running: () => world.replies,
    changed: (value) => seen.events.push(value),
    pause: 2
  })
  t.after(() => release.close())
  world.release = release
  world.call = (op, more) => release.invoke({ op, ...more })
  world.phase = async () => (await world.call('status')).phase
  world.until = async (phase) => {
    for (let i = 0; i < 500 && (await world.phase()) !== phase; i++) await wait(2)
    assert.equal(await world.phase(), phase)
  }
  world.ready = async () => {
    await world.call('check')
    world.download.resolve()
    await world.until('ready')
  }
  return world
}

test('a copy without an installer never looks for versions', async () => {
  const release = createRelease({ source: null, running: () => 0, changed: assert.fail })
  const view = await release.invoke({ op: 'check', force: true })
  assert.equal(view.supported, false)
  assert.match(view.current, /^\d+\.\d+\.\d+/)
  await assert.rejects(release.invoke({ op: 'install' }), /no update ready/)
  release.close()
})
test('checks are spaced out unless asked, and share one request', async (t) => {
  const world = setup(t, { found: false })
  await Promise.all([world.call('check'), world.call('check', { force: true })])
  assert.equal((await world.call('check')).phase, 'idle')
  assert.equal(world.seen.checks, 1)
  await world.call('check', { force: true })
  assert.equal(world.seen.checks, 2)
})
test('a new version downloads by itself and is installed only on request', async (t) => {
  const world = setup(t)
  assert.equal((await world.call('check')).phase, 'downloading')
  for (const percent of [10.1, 10.6, 10.9, 55]) world.updater.emit('download-progress', { percent })
  const shown = world.seen.events.filter((e) => e.phase === 'downloading').map((e) => e.percent)
  assert.deepEqual(shown, [0, 10, 55])
  await assert.rejects(world.call('install'), /no update ready/)
  world.download.resolve()
  await world.until('ready')
  await wait(20)
  assert.equal(world.seen.installs, 0)
  await world.call('install')
  assert.equal(world.seen.installs, 1)
  await assert.rejects(world.call('install'), /no update ready/)
})
test('the restart waits for replies, can be cancelled and can be forced', async (t) => {
  const world = setup(t)
  await world.ready()
  world.replies = 2
  assert.equal((await world.call('install')).replies, 2)
  world.replies = 1
  await wait(20)
  assert.equal((await world.call('status')).replies, 1)
  assert.equal((await world.call('cancel')).phase, 'ready')
  world.replies = 0
  await wait(20)
  assert.equal(world.seen.installs, 0)

  world.replies = 1
  await world.call('install')
  // Asking again without `now` keeps waiting.
  await world.call('install')
  await wait(20)
  assert.equal(world.seen.installs, 0)
  await world.call('install', { now: true })
  await world.until('installing')
  assert.equal(world.seen.installs, 1)
})
test('cancelling and asking again leaves a single wait', async (t) => {
  const world = setup(t)
  await world.ready()
  world.replies = 1
  await world.call('install')
  await world.call('cancel')
  await world.call('install')
  world.replies = 0
  await wait(30)
  assert.equal(world.seen.installs, 1)
})
test('failures are explained without raw details and can be tried again', async (t) => {
  const world = setup(t)
  world.failure = Object.assign(Error('https://user:synthetic@example.invalid'), { code: 'ENOTFOUND' })
  world.updater.emit('error', world.failure)
  const offline = await world.call('check')
  assert.equal(offline.phase, 'failed')
  assert.match(offline.error, /could not reach/)
  assert.doesNotMatch(offline.error, /synthetic/)
  world.failure = Object.assign(Error('none'), { code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' })
  assert.match((await world.call('check', { force: true })).error, /no published version/)
  world.failure = null
  await world.call('check', { force: true })
  world.download.reject(Object.assign(Error('sha512'), { code: 'ERR_CHECKSUM_MISMATCH' }))
  await world.until('failed')
  assert.match((await world.call('status')).error, /discarded/)
  await assert.rejects(world.call('install'), /no update ready/)
})
test('closing stops a wait without installing', async (t) => {
  const world = setup(t)
  await world.ready()
  world.replies = 1
  await world.call('install')
  world.release.close()
  world.replies = 0
  await wait(20)
  assert.equal(world.seen.installs, 0)
  assert.equal(world.updater.listenerCount('error'), 0)
})
test('the installed app and the release script use the same repository', () => {
  assert.deepEqual(feed, { provider: 'github', owner: 'Hyaxe', repo: 'hwork' })
})
