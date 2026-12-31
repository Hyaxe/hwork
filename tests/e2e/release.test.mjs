import test from 'node:test'
import assert from 'node:assert/strict'
import { withDemo } from './harness.mjs'

test('a new version downloads, waits for replies before the restart and explains a failure', async () => {
  await withDemo(async (page) => {
    const offer = page.locator('footer').getByRole('button', { name: 'Restart to update' })
    await offer.click()
    await page.locator('footer [aria-label="Settings"]').click()
    const row = page.locator('#release')
    // Demo threads are working and waiting for an approval.
    await row.getByText(/^9\.0\.0 installs after \d+ repl/).waitFor()
    await row.getByRole('button', { name: 'Cancel' }).click()
    await row.getByText('9.0.0 is ready').waitFor()
    await row.getByRole('button', { name: 'Restart to update' }).click()
    await row.getByRole('button', { name: 'Restart now' }).click()
    // The demo has nothing to replace.
    await row.getByText('hwork could not start the update.').waitFor()
    await offer.waitFor({ state: 'detached' })
    await row.getByRole('button', { name: 'Check for updates' }).click()
    await row.getByText('9.0.0 is ready').waitFor()
    assert.equal(await offer.count(), 1)
  })
})
