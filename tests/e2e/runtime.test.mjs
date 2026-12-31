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
        await page.locator('[aria-label="Live stats of Orbit Edge"]').getByText('GB /').waitFor()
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

test('a new thread finds its project by typing and hands the focus back to the text', async () => {
  await withDemo(async (page) => {
    await page.locator('[aria-label="New thread"]').click()
    await page.locator('main h1[title="New thread"]').waitFor()
    const trigger = page.getByRole('button', { name: /^Project: / })
    const search = page.getByRole('combobox', { name: 'Search projects' })
    const focused = () => page.waitForFunction(() => document.activeElement?.matches('[data-composer]'))

    await trigger.click()
    await search.fill('zzz')
    await page.getByText('No project matches “zzz”.').waitFor()
    await page.screenshot({ path: 'artifacts/ui/project-none.png' })
    await page.keyboard.press('Enter')
    assert.ok(await search.isVisible(), 'Enter without a match must not choose anything')
    await search.fill('')
    await page.screenshot({ path: 'artifacts/ui/project-list.png' })
    await search.fill('orbit con')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Project: Orbit Console' }).waitFor()
    await focused()

    await trigger.click()
    assert.match(await page.locator('[role=option][aria-selected=true]').innerText(), /Orbit Console$/)
    await page.keyboard.press('Enter')
    await search.waitFor({ state: 'detached' })
    await page.waitForTimeout(300)
    await focused()

    await trigger.click()
    await page.getByRole('option', { name: 'No project' }).click()
    await page.getByRole('button', { name: 'Project: No project' }).waitFor()
    await focused()
  })
})

test('a new thread is listed as a draft only while something is written', async () => {
  await withDemo(async (page) => {
    const rows = page.locator('[data-thread]')
    const drafts = rows.filter({ hasText: 'Draft' })
    await rows.first().waitFor()
    const before = await rows.count()
    await page.locator('[aria-label="New thread"]').click()
    await page.locator('main h1[title="New thread"]').waitFor()
    await page.waitForTimeout(500)
    assert.equal(await rows.count(), before)

    const editor = page.locator('[data-composer]').first()
    await editor.fill('An idea for later')
    await drafts.waitFor()
    await page.waitForTimeout(400)
    await page.screenshot({ path: 'artifacts/ui/draft.png' })
    await editor.fill('')
    await drafts.waitFor({ state: 'detached' })
    await editor.fill('An idea for later')
    await drafts.waitFor()

    await page.locator('[aria-label="New thread"]').click()
    await page.waitForFunction(() => document.querySelector('[data-composer]')?.value === '')
    assert.equal(await rows.count(), before + 1)
    await drafts.click()
    await page.waitForFunction(
      () => document.querySelector('[data-composer]')?.value === 'An idea for later'
    )
    await page.keyboard.press('Enter')
    await drafts.waitFor({ state: 'detached' })
    assert.equal(await rows.count(), before + 1)
  })
})
