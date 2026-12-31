import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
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

test('a link to a file opens it at its line, and one outside the project says so', async () => {
  await withDemo(async (page) => {
    await page.locator('aside').getByText('Update the setup guide').first().click()
    await page.locator('[data-composer]').first().fill('Show a file link')
    await page.locator('[aria-label="Send message"]').click()
    const reply = page.locator('[data-turn]').filter({ hasText: 'Show a file link' })
    await reply.getByRole('link', { name: 'the handler' }).click()
    const editor = page.locator('.cm-content:visible')
    await editor.getByText('ceiling').first().waitFor()
    await reply.getByRole('link', { name: 'its test' }).click()
    await editor
      .getByText('describe', { exact: false })
      .or(editor.getByText('vitest'))
      .first()
      .waitFor()
    await reply.getByRole('link', { name: 'Outside' }).click()
    await page.getByText('That file is outside this project.').waitFor()

    assert.equal(await page.getByText('From before the last edit').count(), 0)
    await page.locator('[data-composer]').first().fill('Change it after the tests')
    await page.locator('[aria-label="Send message"]').click()
    await page.getByText(/^From before the last edit: npm test/).waitFor()

    await page.locator('[aria-label="Thread actions"]').click()
    await page.getByRole('menuitem', { name: 'View instructions' }).click()
    await page.getByRole('dialog').getByText('You run inside hwork').waitFor()
  })
})

test('a chat shows a picture of a local page until the setting says never', async () => {
  const site = http.createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<body style="background:#fde68a;font:40px sans-serif"><h1>Sample page</h1>')
  })
  site.listen(0, '127.0.0.1')
  await once(site, 'listening')
  const url = 'http://127.0.0.1:' + site.address().port + '/'
  try {
    await withDemo(async (page) => {
      const send = async (text) => {
        await page.locator('[data-composer]').first().fill(text)
        await page.locator('[aria-label="Send message"]').click()
      }
      await page.locator('aside').getByText('Update the setup guide').first().click()
      await send('Look at ' + url)
      const picture = page.locator('[data-turn] img[alt="Page"]')
      await picture.waitFor({ timeout: 30000 })
      await page.waitForFunction(
        () => document.querySelector('[data-turn] img[alt="Page"]').naturalWidth === 1280
      )
      await page.keyboard.press('Control+,')
      await page.locator('#captures [aria-label="Pictures of local pages"]').click()
      await page.getByRole('option', { name: 'Never' }).click()
      await page.getByText('Back to hwork').click()
      await send('Look at ' + url)
      await page.getByText('hwork cannot take pictures of pages in this chat.').first().waitFor()
      assert.equal(await picture.count(), 1)
    })
  } finally {
    site.closeAllConnections()
    site.close()
  }
})

test('a long command keeps its answers on screen in a short window with the terminal open', async () => {
  await withDemo(
    async (page) => {
      await page.locator('aside').getByText('Update the setup guide').first().click()
      await page.locator('[data-composer]').first().fill('Ask for approval with a long command')
      await page.keyboard.press('Enter')
      const allow = page.getByRole('button', { name: /Allow once/ })
      await allow.waitFor()
      await page.locator('[aria-label="Terminal"]').first().click()
      await page.locator('[aria-label="Project terminal"]').waitFor()
      await page.waitForTimeout(700)
      const reachable = await allow.evaluate((button) => {
        const box = button.getBoundingClientRect()
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return button.contains(hit)
      })
      await page.screenshot({ path: 'artifacts/ui/a-terminal.png' })
      assert.ok(reachable, 'The approval buttons are covered or off screen')
      await allow.click({ timeout: 3000 })
      await allow.waitFor({ state: 'detached' })
    },
    { width: 1000, height: 640 }
  )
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

test('a chat beside a server runs an approved command in a terminal of its own', async () => {
  await withDemo(async (page) => {
    await page.locator('nav[aria-label="Areas"] button').filter({ hasText: 'Servers' }).click()
    await page
      .locator('nav[aria-label="Servers"]')
      .getByText('Orbit Edge', { exact: true })
      .first()
      .dblclick()
    await page.locator('.xterm:visible').first().waitFor()
    const tabs = page.locator('[data-server-tabs] [role=tab]')
    /** What each open terminal printed. Its text is drawn, so the page does not hold it. */
    const screens = () =>
      page.evaluate(async () => {
        const { call } = await import('/src/lib/api.ts')
        const [{ id, terminals }] = (await call('servers', 'list')).filter((s) => s.connected)
        return Promise.all(
          terminals.map(async (t) => (await call('servers', 'attach', { id, terminalId: t.id })).output)
        )
      })
    assert.equal(await tabs.count(), 1)

    await page.getByRole('button', { name: 'Server chat' }).click()
    const pane = page.locator('[data-server-chat]')
    const editor = pane.locator('[data-composer]')
    // The effort can be chosen at the narrowest the pane gets, with every control inside it.
    await page.setViewportSize({ width: 900, height: 620 })
    const effort = pane.getByLabel('Reasoning effort')
    await effort.click()
    await page.getByRole('menuitemradio', { name: /^high$/i }).click()
    await pane.getByLabel('Reasoning effort').getByText('High').waitFor()
    const edge = await pane.boundingBox()
    const send = await pane.getByLabel('Send message').boundingBox()
    const chosen = await effort.boundingBox()
    assert.ok(chosen.x + chosen.width <= send.x && send.x + send.width <= edge.x + edge.width)
    if (process.env.HWORK_SHOT) await page.screenshot({ path: process.env.HWORK_SHOT })
    await page.setViewportSize({ width: 1440, height: 900 })
    await editor.fill('Check the disk')
    await editor.press('Enter')
    await pane.getByRole('region', { name: 'Run this on Orbit Edge?' }).waitFor()
    assert.equal(await tabs.count(), 1, 'Nothing opens before the answer')
    await editor.press('1')
    await pane.getByText('Nothing needs attention').waitFor()
    assert.equal(await tabs.count(), 2)
    await tabs.nth(1).getByLabel('A chat types here').waitFor()
    assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true')
    const printed = await screens()
    assert.doesNotMatch(printed[0], /df -h/)
    assert.match(printed[1], /df -h[^]*\/dev\/vda1/)

    // With access, the next one does not ask and lands in the terminal picked for it.
    await pane.getByRole('button', { name: 'Access to Orbit Edge: Ask me' }).click()
    await page.getByRole('menuitemradio', { name: /^Can run commands/ }).click()
    await pane.getByRole('button', { name: 'Access to Orbit Edge: Can run commands' }).waitFor()
    await pane.getByRole('button', { name: 'Terminal for its commands' }).click()
    await page.getByRole('menuitemradio', { name: 'Orbit Edge', exact: true }).click()
    await tabs.nth(0).getByLabel('A chat types here').waitFor()
    await tabs.nth(0).click()
    await editor.fill('run ls')
    await editor.press('Enter')
    await pane.getByText('Nothing needs attention').nth(1).waitFor()
    assert.match((await screens())[0], /\$ ls\r?\n[^]*README\.txt/)
    assert.equal(await tabs.count(), 2)

    await pane.getByRole('button', { name: 'Open in Threads' }).click()
    await page.locator('main h1[title="Check the disk"]').waitFor()
    await page.locator('main').getByRole('button', { name: 'Orbit Edge', exact: true }).first().click()
    await pane.getByText('run ls').first().waitFor()
  })
})

test('a chat beside a remote desktop shows where it acts and stops when the person does', async () => {
  await withDemo(async (page) => {
    await page.locator('nav[aria-label="Areas"] button').filter({ hasText: 'Servers' }).click()
    const list = page.locator('nav[aria-label="Servers"]')
    await list.getByText('Orbit Desktop', { exact: true }).dblclick()
    const desktop = page.getByLabel('Desktop of Orbit Desktop')
    await desktop.waitFor()
    await page.getByRole('button', { name: 'Server chat' }).click()
    const pane = page.locator('[data-server-chat]')
    const editor = pane.locator('[data-composer]')
    const notice = page.locator('[data-desktop] [role=status]')
    // The desktop follows the size of its pane, which the chat has just changed.
    await page.waitForTimeout(700)

    await editor.fill('Take a screenshot')
    await editor.press('Enter')
    await pane.getByRole('region', { name: 'Look at Orbit Desktop?' }).waitFor()
    await notice.getByText('waits for your answer').waitFor()
    await editor.press('2')
    await pane.getByRole('button', { name: 'Access to Orbit Desktop: Can look' }).waitFor()
    const picture = pane.locator('img[alt="Desktop"]')
    await picture.waitFor()
    assert.ok(await picture.evaluate((img) => img.decode().then(() => img.naturalWidth > 200)))

    await editor.fill('Click on reports')
    await editor.press('Enter')
    await pane.getByRole('region', { name: 'Click on Orbit Desktop?' }).waitFor()
    const spot = await page.locator('[data-spot]').boundingBox()
    const box = await desktop.boundingBox()
    assert.ok(Math.abs(spot.x + spot.width / 2 - box.x - 50) < 3)
    assert.ok(Math.abs(spot.y + spot.height / 2 - box.y - 46) < 3)
    await editor.press('3')
    await page.locator('[data-spot]').waitFor({ state: 'detached' })
    await pane.getByText(/denied/).waitFor()

    await pane.getByRole('button', { name: 'Access to Orbit Desktop: Can look' }).click()
    await page.getByRole('menuitemradio', { name: /^Can control/ }).click()
    await pane.getByRole('button', { name: 'Access to Orbit Desktop: Can control' }).waitFor()
    await editor.fill('type hello')
    await editor.press('Enter')
    await notice.getByText('is using this desktop').waitFor()
    await notice.getByRole('button', { name: 'Stop' }).click()
    await pane.getByText(/took over this desktop/).waitFor()
    await notice.waitFor({ state: 'detached' })
  })
})

test('access to many servers is found by typing and stays at the top', async () => {
  await withDemo(async (page) => {
    await page.evaluate(async () => {
      const { call } = await import('/src/lib/api.ts')
      for (let i = 1; i <= 14; i++)
        await call('servers', 'save', {
          name: 'worker-' + i,
          host: '192.0.2.' + i,
          port: 22,
          username: 'deploy',
          auth: 'agent',
          jumpId: null,
          folder: i % 2 ? 'Europe' : 'America',
          tags: [],
          environment: 'dev'
        })
    })
    await page.locator('[aria-label="New thread"]').first().click()
    await page.getByText('Servers and databases', { exact: true }).click()
    const rows = page.locator('[data-resource]')
    await page.getByRole('button', { name: 'Show all 18' }).waitFor()
    await page.getByLabel('Find a server or database').fill('europe worker-13')
    await page.waitForFunction(() => document.querySelectorAll('[data-resource]').length === 1)
    await page.getByLabel('Access to worker-13').click()
    await page.getByRole('option', { name: 'Can read' }).click()
    await page.getByRole('heading', { name: 'In use' }).waitFor()
    await page.getByLabel('Find a server or database').fill('')
    await page.getByRole('button', { name: 'Show all 17' }).waitFor()
    assert.match(await rows.first().innerText(), /worker-13[^]*left[^]*Can read/)
  })
})

test('the large view zooms to the real size, copies and closes from its left end or with Escape', async () => {
  await withDemo(async (page) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.locator('[aria-label="New thread"]').click()
    await page.locator('main h1[title="New thread"]').waitFor()
    const editor = page.locator('[data-composer]').first()
    await editor.evaluate(async (input) => {
      const canvas = new OffscreenCanvas(2400, 1200)
      canvas.getContext('2d').fillRect(0, 0, 900, 900)
      const clipboardData = new DataTransfer()
      clipboardData.items.add(
        new File([await canvas.convertToBlob()], 'wide.png', { type: 'image/png' })
      )
      input.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData })
      )
    })
    await page.locator('[aria-label^="Remove Screenshot-"]').waitFor()
    await editor.fill('Synthetic test')
    await page.locator('[aria-label="Send message"]:not(:disabled)').click()
    const thumbnail = page.locator('[data-turn] [aria-label^="Preview "]').first()
    await thumbnail.click()
    const viewer = page.locator('[data-viewer]')
    await viewer.getByText('2400 × 1200').waitFor()
    const close = viewer.getByLabel('Close preview')
    assert.ok((await close.boundingBox()).x < 60)
    await viewer.locator('img').click()
    await viewer.getByText('100%', { exact: true }).waitFor()
    await viewer.getByLabel('Copy image').click()
    await page.getByText('Image copied').waitFor()
    // An open tooltip must not keep the key from the viewer.
    await viewer.getByLabel('Zoom out').hover()
    await page.locator('[data-tooltip-content]').getByText('Zoom out').waitFor()
    await page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'detached' })
    await thumbnail.click()
    await close.click()
    await viewer.waitFor({ state: 'detached' })
  })
})

test('a picture on a server opens in its tab and in the large view', async () => {
  await withDemo(async (page) => {
    await page.locator('nav[aria-label="Areas"] button').filter({ hasText: 'Servers' }).click()
    await page
      .locator('nav[aria-label="Servers"]')
      .getByText('Orbit Edge', { exact: true })
      .first()
      .dblclick()
    await page.locator('.xterm:visible').first().waitFor()
    const uploaded = page.evaluate(async () => {
      const { call } = await import('/src/lib/api.ts')
      const { id } = (await call('servers', 'list')).find((s) => s.connected)
      const canvas = new OffscreenCanvas(1200, 700)
      const paint = canvas.getContext('2d')
      paint.fillStyle = 'teal'
      paint.fillRect(0, 0, 1200, 700)
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
      const data = btoa(String.fromCharCode(...bytes))
      return call('servers', 'upload', { id, path: '/home/orbit', name: 'front.png', data })
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Upload' }).click()
    assert.equal(await uploaded, true)
    await page.getByRole('button', { name: 'More file actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Refresh' }).click()
    await page.getByText('front.png', { exact: true }).first().dblclick()
    const picture = page.getByRole('button', { name: 'Preview front.png' })
    await picture.click()
    await page.locator('[data-viewer]').getByText('1200 × 700').waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('button', { name: 'Saved' }).count(), 0)
    if (process.env.HWORK_SHOT) await page.screenshot({ path: process.env.HWORK_SHOT })
  })
})

test('FTP and SFTP folders open in a tab and a remote desktop too', async () => {
  await withDemo(async (page) => {
    await page.locator('nav[aria-label="Areas"] button').filter({ hasText: 'Servers' }).click()
    const list = page.locator('nav[aria-label="Servers"]')
    const main = page.locator('section[aria-label="Servers"]')
    const files = page.getByRole('listbox', { name: 'Remote files' })

    await list.getByText('Orbit Media', { exact: true }).dblclick()
    await files.getByText('public', { exact: true }).dblclick()
    await files.getByText('robots.txt', { exact: true }).dblclick()
    await page.locator('.cm-content').getByText('User-agent').waitFor()
    assert.equal(await main.getByRole('button', { name: 'Server chat' }).count(), 0)
    assert.equal(await main.getByRole('button', { name: 'Live stats' }).count(), 0)

    await list.getByText('Orbit Backups', { exact: true }).dblclick()
    await files.getByText('README.txt', { exact: true }).waitFor()

    await list.getByText('Orbit Desktop', { exact: true }).dblclick()
    const desktop = main.getByLabel('Desktop of Orbit Desktop')
    await desktop.waitFor()
    /** Whether the picture fills the tab, and a sum that changes with it. */
    const look = () =>
      desktop.evaluate((canvas) => {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
        const { clientWidth, clientHeight } = canvas.parentElement
        return {
          fits: Math.abs(canvas.width - clientWidth) < 2 && canvas.height === clientHeight,
          sum: data.reduce((sum, value, at) => (sum * 31 + value + at) | 0, 0)
        }
      })
    async function changes(from) {
      for (let tries = 0; tries < 50; tries++) {
        const now = await look()
        if (now.fits && now.sum !== from) return now.sum
        await page.waitForTimeout(100)
      }
      throw Error('The desktop did not change.')
    }
    const first = await changes()
    await page.keyboard.type('hello')
    const typed = await changes(first)
    const box = await desktop.boundingBox()
    await page.mouse.move(box.x + 300, box.y + 105)
    await page.mouse.down()
    await page.mouse.move(box.x + 360, box.y + 160, { steps: 4 })
    await page.mouse.up()
    const moved = await changes(typed)
    await page.setViewportSize({ width: 1200, height: 760 })
    await changes(moved)
    await main.getByRole('button', { name: 'Send Ctrl Alt Del' }).waitFor()
    // Another tab stops the pictures, and the whole desktop is there on the way back.
    await main.getByRole('tab', { name: 'Orbit Backups' }).click()
    await main.getByRole('tab', { name: 'Orbit Desktop' }).click()
    await changes()
    await main.getByRole('button', { name: 'Close Orbit Desktop' }).click()
    await list.getByText('Orbit Desktop', { exact: true }).click()
    await main.getByText('Not connected', { exact: true }).waitFor()

    await page.getByRole('button', { name: 'Add server' }).click()
    await page.getByRole('menuitem', { name: 'New server' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Paste an SSH command or an address').fill('ftps://web@example.invalid')
    assert.equal(await dialog.getByLabel('Port').inputValue(), '990')
    await dialog.getByLabel('Encryption').click()
    await page.getByRole('option', { name: 'TLS', exact: true }).click()
    assert.equal(await dialog.getByLabel('Port').inputValue(), '21')
    await dialog.getByLabel('Type', { exact: true }).click()
    await page.getByRole('option', { name: 'Remote Desktop (RDP)' }).click()
    assert.equal(await dialog.getByLabel('Port').inputValue(), '3389')
  })
})

test('a provider is updated from Settings and manual installs show what to do', async () => {
  await withDemo(async (page) => {
    await page.locator('footer button[title^="New version"]').click()
    const codex = page.getByRole('region', { name: 'Codex' })
    const opencode = page.getByRole('region', { name: 'OpenCode' })
    // The demo thread of Codex waits for an approval.
    await codex.getByRole('button', { name: 'Update Codex to 0.182.1' }).click()
    await codex.getByText('Waiting for 1 reply').waitFor()
    await opencode.getByRole('button', { name: 'Update OpenCode to 1.5.2' }).click()
    await opencode.getByText('Updating to 1.5.2').waitFor()
    await page.getByText('OpenCode updated to 1.5.2').waitFor()
    assert.equal(await opencode.getByRole('button', { name: /^Update/ }).count(), 0)
    await codex.getByRole('button', { name: 'Cancel the update of Codex' }).click()
    await codex.getByRole('button', { name: 'Update Codex to 0.182.1' }).waitFor()
    await page.getByText('0.9.3 available').click()
    await page
      .getByText('Update it with the tool that installed it, then select Check again.')
      .waitFor()
  })
})

test('Learn mode asks without a favourite, teaches, quizzes before a commit and reviews', async () => {
  await withDemo(async (page) => {
    await page.locator('aside').getByText('Fix retry backoff and review tests').first().click()
    await page.locator('main h1[title="Fix retry backoff and review tests"]').waitFor()
    const learn = page.getByRole('button', { name: 'Learn mode' })
    await learn.click()
    await page.locator('[aria-label="Learn mode"][aria-pressed="true"]').waitFor()
    const editor = page.locator('[data-composer]').first()
    await editor.fill('Ask me a question about the rollout')
    await page.keyboard.press('Enter')
    const card = page.getByRole('region', { name: 'Choose a rollout strategy' })
    await card.waitFor()
    assert.equal(await card.getByText(/recommended/i).count(), 0)
    await card.getByRole('button', { name: 'Teach me' }).click()
    const panel = page.getByRole('region', { name: 'Tutor' })
    await panel.getByText('What would you look at', { exact: false }).waitFor()
    await page.screenshot({ path: 'artifacts/ui/learn-question.png' })
    await card.getByRole('button', { name: /Canary/ }).click()
    const answer = card.getByRole('button', { name: 'Answer', exact: true })
    assert.ok(await answer.isDisabled())
    await card.getByLabel('Why this one?').fill('Real delays show up')
    await answer.click()
    const decision = page.getByRole('region', { name: 'Your decision' })
    await decision.getByText('The model had marked Staging.').waitFor()
    await page.screenshot({ path: 'artifacts/ui/learn-decision.png' })

    await page.getByRole('button', { name: 'Changes', exact: true }).click()
    await page.getByLabel('Commit message').fill('Keep the last error')
    await page.getByRole('button', { name: /^Commit \d/ }).click()
    const dialog = page.getByRole('dialog')
    const [first, second] = [
      dialog.getByLabel('What does the caller of deliver see'),
      dialog.getByLabel('Why does the wait have a ceiling?')
    ]
    await first.fill('The error of the last attempt')
    await second.fill('No idea')
    await dialog.getByRole('button', { name: 'Check my answers' }).click()
    await dialog.getByText('Not yet.').waitFor()
    await page.screenshot({ path: 'artifacts/ui/learn-quiz.png' })
    await dialog.getByRole('button', { name: 'Explain it to me' }).click()
    await panel.getByText('Where would you log that failure?', { exact: false }).waitFor()

    await page.getByRole('button', { name: 'Changes', exact: true }).click()
    await page.getByRole('button', { name: /^Commit \d/ }).click()
    await second.fill('Waits double, so they need a limit')
    await dialog.getByRole('button', { name: 'Answer again' }).click()
    await dialog.getByText('You know this change').waitFor()
    await dialog.getByRole('button', { name: 'Commit', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.waitForFunction(() => !document.querySelector('[aria-label="Commit message"]')?.value)
  })
})
