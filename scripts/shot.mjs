import { withDemo } from '../tests/e2e/harness.mjs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
const [steps, out, width = '1440', height = '900'] = process.argv.slice(2)
if (!out) throw Error('Usage: node scripts/shot.mjs /|steps.mjs output.png [width] [height]')
await withDemo(
  async (page, server) => {
    if (steps.endsWith('.mjs'))
      await (await import(pathToFileURL(resolve(steps)).href)).default(page, server)
    else if (steps.startsWith('/')) {
      const dest = new URL(steps, page.url())
      if (dest.origin !== new URL(page.url()).origin) throw Error('Use a local path')
      if (steps !== '/') await page.goto(dest.href)
    } else
      for (const step of steps.split('>')) {
        const name = step.trim()
        if (name.startsWith('key=')) await page.keyboard.press(name.slice(4))
        else if (name.startsWith('wait=')) await page.waitForTimeout(Number(name.slice(5)))
        else if (name.startsWith('css=')) await page.locator(name.slice(4)).first().click()
        else await page.getByText(name, { exact: true }).first().click()
      }
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(350)
    await page.screenshot({ path: out, animations: 'disabled' })
  },
  { width: Number(width), height: Number(height) }
)
