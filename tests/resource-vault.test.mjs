import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createVault } from '../electron/vault.cjs'

test('Vault remembers only chosen credentials and invalidates requests on lock', async () => {
  const store = new Map()
  const vault = createVault('', {
    store,
    prompt: async (label) => ({ secret: 'synthetic', remember: label === 'remember' })
  })
  await vault.get('one', 'temporary')
  assert.equal(store.size, 0)
  await vault.get('two', 'remember')
  assert.equal(store.get('two'), 'synthetic')
  await vault.forget('two')
  assert.equal(store.size, 0)
  const pending = vault.get('three', 'remember')
  await vault.forget('three')
  await assert.rejects(pending, /cancelled/)
  await vault.put('four', { secret: 'typed', remember: true })
  assert.equal(store.get('four'), 'typed')
  await vault.put('four', { secret: 'changed', remember: false })
  assert.equal(store.has('four'), false)
  assert.equal(await vault.get('four'), 'changed')
  vault.close()
})
test(
  'CurrentUser DPAPI round trip for disposable input',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'hwork-dpapi-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const secret = 'fictional synthetic unicode ' + String.fromCharCode(305)
    const vault = createVault(root, { prompt: async () => ({ secret, remember: true }) })
    await vault.get('demo', 'Synthetic')
    vault.close()
    const dir = join(root, 'vault')
    assert.ok(!readFileSync(join(dir, readdirSync(dir)[0])).includes(secret))
    const next = createVault(root, { prompt: async () => assert.fail() })
    assert.equal(await next.get('demo'), secret)
    await next.forget('demo')
    assert.deepEqual(readdirSync(dir), [])
    next.close()
  }
)
