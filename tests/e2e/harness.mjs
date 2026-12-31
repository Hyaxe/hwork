import { chromium } from 'playwright-core'
import { startWeb } from '../../scripts/web.mjs'

export async function withDemo(run, viewport = { width: 1440, height: 900 }) {
  const server = await startWeb({ demo: true, port: 0, watch: false })
  let browser
  try {
    for (const channel of ['chrome', 'msedge']) {
      try {
        browser = await chromium.launch({ channel, headless: true })
        break
      } catch (e) {
        if (channel === 'msedge') throw e
      }
    }
    const page = await browser.newPage({ viewport })
    const failures = []
    page.on('response', (response) => {
      if (response.status() >= 400)
        failures.push(response.status() + ' ' + new URL(response.url()).pathname)
    })
    page.on('pageerror', (err) => failures.push(err.message))
    page.setDefaultTimeout(15000)
    page.on('pageerror', (err) => console.error(err.message))
    await page.goto(server.url)
    await page
      .locator('[aria-label="Areas"], [data-composer], vite-error-overlay')
      .first()
      .waitFor({ state: 'attached', timeout: 45000 })
      .catch(async (error) => {
        throw new Error(error.message + ' ' + (await page.locator('body').innerText()).slice(0, 500))
      })
    const failure = await page
      .locator('vite-error-overlay')
      .first()
      .textContent({ timeout: 100 })
      .catch(() => null)
    if (failure !== null) throw Error('Vite could not render the UI. ' + failure.slice(0, 500))
    await page.evaluate(() => document.fonts.ready)
    const result = await run(page, server)
    if (failures.length) throw Error(failures.slice(0, 6).join('\n'))
    return result
  } finally {
    try {
      await browser?.close()
    } finally {
      await server.close()
    }
  }
}
