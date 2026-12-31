const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

module.exports = async function smoke(win, errors) {
  const run = (expression) => win.webContents.executeJavaScript(expression)
  function check() {
    if (errors.length) throw Error('Renderer error: ' + errors.join('\n'))
  }
  async function until(expression) {
    for (let i = 0; i < 120; i++) {
      check()
      if (await run('Boolean(' + expression + ')')) return
      await wait(80)
    }
    throw Error('Timed out: ' + expression + ' ' + (await run('document.body.innerText.slice(-420)')))
  }
  function select(selector) {
    return 'document.querySelector(' + JSON.stringify(selector) + ')'
  }
  async function click(selector) {
    const target = select(selector)
    await until(target)
    await run(target + '.click()')
  }
  await until(select('[data-composer]'))
  await click('[aria-label="New thread"]')
  await until('document.querySelector("main h1")?.textContent.trim()==="New thread"')
  await run(
    '(()=>{const input=document.querySelector("[data-composer]");input.value="Synthetic test";input.dispatchEvent(new Event("input",{bubbles:true}))})()'
  )
  await click('[aria-label="Send message"]:not(:disabled)')
  const reply = `[...document.querySelectorAll('[data-turn]')].some(el=>el.innerText.includes('Synthetic test')&&el.getAttribute('aria-busy')!=='true'&&!!el.querySelector('[aria-label="Copy answer"]'))`
  await until(reply)
  for (const area of ['Servers', 'Databases', 'Threads']) {
    const button =
      '[...document.querySelectorAll("nav button")].find(el=>el.textContent.trim()===' +
      JSON.stringify(area) +
      ')'
    await until(button)
    await run(button + '.click()')
    await until(button + '.getAttribute("aria-current")==="page"')
    await wait(300)
  }
  await until(reply)
  const dir = path.resolve(__dirname, '../artifacts')
  fs.mkdirSync(dir, { recursive: true })
  const image = await win.webContents.capturePage()
  check()
  if (image.isEmpty()) throw Error('Empty Electron capture.')
  fs.writeFileSync(path.join(dir, 'live-runtime.png'), image.toPNG())
  console.log('PASS Electron demo, scripted reply, Servers, Databases and Threads')
  win.close()
}
