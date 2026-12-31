import test from 'node:test'
import assert from 'node:assert/strict'
import { withDemo } from './harness.mjs'
test('demo signs in, restores a draft, handles pasted images and streams a reply across area changes', async () => {
  await withDemo(async (page) => {
    assert.equal(new URL(page.url()).search, '')
    assert.equal(await page.evaluate(() => document.cookie), '')
    await page.locator('[aria-label="New thread"]').click()
    await page.locator('main h1[title="New thread"]').waitFor()
    const editor = page.locator('[data-composer]').first()
    const opened = await page.evaluate(() => performance.timeOrigin)
    await editor.fill('Show a synthetic SQL query')
    const icon = await page.locator('link[rel="icon"]').getAttribute('href')
    assert.ok(icon)
    assert.equal((await page.request.get(new URL(icon, page.url()).href)).status(), 200)
    await editor.evaluate((input) => {
      const png =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      const clipboardData = new DataTransfer()
      clipboardData.items.add(
        new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'sample.png', {
          type: 'image/png'
        })
      )
      input.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData })
      )
    })
    const remove = page.locator('[aria-label^="Remove Screenshot-"]')
    await remove.click()
    await remove.waitFor({ state: 'detached' })
    await page.locator('[aria-label="Send message"]').click()
    const reply = page.locator('[data-turn]').filter({ hasText: 'Show a synthetic SQL query' })
    await reply.waitFor()
    await reply.locator('pre code span').first().waitFor({ timeout: 30000 })
    await page.locator('[aria-label="Terminal"]').first().click()
    await page.locator('[aria-label="Project terminal"]').waitFor()
    for (const area of ['Servers', 'Databases', 'Threads']) {
      const button = page.locator('nav[aria-label="Areas"] button').filter({ hasText: area })
      await button.click()
      await page.locator('nav [aria-current="page"]').filter({ hasText: area }).waitFor()
      if (area === 'Servers') {
        await page
          .locator('nav[aria-label="Servers"]')
          .getByText('Orbit Edge', { exact: true })
          .first()
          .dblclick()
        await page.locator('.xterm:visible').first().waitFor()
      }
      if (area === 'Databases') {
        await page.locator('[aria-label="New query"]').first().click()
        await page.locator('.cm-editor:visible').first().waitFor()
      }
    }
    await reply.waitFor()
    await page.waitForTimeout(700)
    assert.equal(
      await page.evaluate(() => performance.timeOrigin),
      opened,
      'First use of a lazy dependency reloaded the page'
    )
    await editor.fill('Persistent draft')
    await page.waitForTimeout(900)
    await page.reload()
    await editor.waitFor({ state: 'attached', timeout: 30000 }).catch(async (error) => {
      throw Error(error.message + ' ' + (await page.locator('body').innerText()).slice(0, 500))
    })
    await page.waitForFunction(
      () => document.querySelector('[data-composer]')?.value === 'Persistent draft'
    )
  })
})

test('keys reach projects, threads and tabs, and a renamed project shows everywhere', async () => {
  await withDemo(async (page) => {
    const title = page.locator('section > header h1')
    await page.locator('[data-thread]').nth(2).click()
    const first = await title.textContent()
    await page.keyboard.press('Alt+ArrowDown')
    await page.waitForFunction(
      (old) => document.querySelector('section > header h1')?.textContent !== old,
      first
    )

    await page.keyboard.press('Alt+P')
    await page.getByRole('button', { name: 'Edit Orbit Console' }).click()
    await page.getByRole('textbox', { name: 'Name' }).fill('Orbit web')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Edit Orbit web' }).waitFor()
    await page
      .locator('input[type=file][aria-label="Project picture"]')
      .setInputFiles('static/claude.png')
    await page.getByRole('button', { name: 'Edit Orbit web' }).locator('img').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('aside').getByText('Orbit web').first().waitFor()

    await page.keyboard.press('Control+3')
    await page.keyboard.press('Alt+N')
    await page.locator('.cm-content:visible').click()
    await page.keyboard.press('Alt+W')
    await page.locator('.cm-content').waitFor({ state: 'detached' })
  })
})
