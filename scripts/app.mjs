/**
 * Opens hwork in a browser window of its own: no tabs, no address bar, no terminal left behind.
 * The first process builds the interface when it changed, starts the runtime in the background and
 * leaves. The runtime ends a minute after its last window closes.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const self = fileURLToPath(import.meta.url)
const home = resolve(dirname(self), '..')
process.chdir(home)
const { values } = parseArgs({
  options: {
    demo: { type: 'boolean' },
    port: { type: 'string', default: '5173' },
    'no-open': { type: 'boolean' },
    tab: { type: 'boolean' },
    serve: { type: 'boolean' }
  }
})
const port = Number(values.port)
if (values.serve) await serve()
else await open()

async function serve() {
  const { startServer } = await import('../server/http.cjs')
  const root = values.demo
    ? mkdtempSync(join(tmpdir(), 'hwork-demo-'))
    : join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'hwork')
  const clean = () => values.demo && rmSync(root, { recursive: true, force: true, maxRetries: 10 })
  let instance
  try {
    const options = { root, demo: values.demo }
    instance = await startServer({ ...options, port }).catch((error) => {
      if (error.code !== 'EADDRINUSE') throw error
      return startServer({ ...options, port: 0 })
    })
  } catch (error) {
    clean()
    process.send?.({ error: error.message })
    process.exitCode = 1
    process.disconnect?.()
    return
  }
  process.send?.({ url: instance.url, attached: instance.attached })
  process.disconnect?.()
  if (instance.attached) return clean()
  let empty = Date.now()
  const watch = setInterval(async () => {
    if (instance.clients) empty = Date.now()
    if (Date.now() - empty < 60000) return
    clearInterval(watch)
    await instance.close()
    clean()
    process.exit()
  }, 2000)
}

function newest(folder) {
  let time = 0
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) time = Math.max(time, statSync(join(entry.parentPath, entry.name)).mtimeMs)
  return time
}
function outdated() {
  const page = join(home, 'build/index.html')
  if (!existsSync(page)) return true
  const inputs = [...['src', 'static', 'vendor'].map(newest)]
  for (const file of ['package-lock.json', 'vite.config.ts', 'svelte.config.js'])
    inputs.push(statSync(file).mtimeMs)
  return Math.max(...inputs) > statSync(page).mtimeMs
}

async function open() {
  if (outdated()) {
    console.log('Preparing hwork. This happens after an update and takes a moment.')
    const built = spawnSync('npm run build', { shell: true, encoding: 'utf8', windowsHide: true })
    if (built.status !== 0) {
      console.error(built.stdout + built.stderr)
      process.exit(1)
    }
  }
  const args = [self, '--serve', '--port', String(port), ...(values.demo ? ['--demo'] : [])]
  const child = spawn(process.execPath, args, {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  })
  const answer = await new Promise((done) => {
    child.once('message', done)
    child.once('error', (error) => done({ error: error.message }))
    child.once('exit', () => done({ error: 'The hwork runtime did not start.' }))
  })
  if (answer.error) {
    console.error(answer.error)
    process.exit(1)
  }
  if (answer.attached) console.log('hwork is already running. This window joins it.')
  if (values['no-open']) console.log(answer.url)
  else show(answer.url)
  child.unref()
}

function show(url) {
  const places = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
  const browser = [
    'Google\\Chrome\\Application\\chrome.exe',
    'Microsoft\\Edge\\Application\\msedge.exe'
  ]
    .flatMap((file) => places.filter(Boolean).map((place) => join(place, file)))
    .find(existsSync)
  // An app window also hands hwork the keys a tab keeps for itself, such as Ctrl+N and Ctrl+1.
  const [command, args] =
    browser && !values.tab
      ? [browser, ['--app=' + url, '--window-size=1480,924']]
      : ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
  spawn(command, args, { detached: true, stdio: 'ignore' }).unref()
}
