import { buildEngine } from './build-engine.mjs'
import { startServer } from '../server/http.cjs'
import { mkdtempSync, rmSync, watch as watchDir } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'

export async function startWeb({ demo = false, port = 5173, watch = true } = {}) {
  const root = demo
    ? mkdtempSync(join(tmpdir(), 'hwork-demo-'))
    : join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'hwork')
  function cleanup() {
    if (demo) rmSync(root, { recursive: true, force: true, maxRetries: 10 })
  }
  let instance
  try {
    await buildEngine()
    instance = await startServer({ root, demo, port, dev: true })
  } catch (e) {
    cleanup()
    throw e
  }
  const watchers = []
  let timer,
    restarting = Promise.resolve()
  if (watch && !instance.attached)
    for (const folder of ['server', 'electron']) {
      watchers.push(
        watchDir(folder, { recursive: true }, () => {
          clearTimeout(timer)
          timer = setTimeout(() => {
            restarting = restarting.then(instance.restart).catch(console.error)
          }, 350)
        })
      )
    }
  return {
    ...instance,
    get clients() {
      return instance.clients
    },
    async close() {
      clearTimeout(timer)
      for (const watcher of watchers) watcher.close()
      await restarting
      await instance.close()
      cleanup()
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({
    options: {
      demo: { type: 'boolean' },
      port: { type: 'string', default: '5173' },
      'no-open': { type: 'boolean' },
      'no-watch': { type: 'boolean' }
    }
  })
  const instance = await startWeb({
    demo: values.demo,
    port: Number(values.port),
    watch: !values['no-watch']
  })
  console.log(
    'hwork' + (values.demo ? ' demo' : '') + (instance.attached ? ' attached' : '') + ' ' + instance.url
  )
  if (!values['no-open'])
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', instance.url], {
      windowsHide: true,
      detached: true,
      stdio: 'ignore'
    }).unref()
  for (const event of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.once(event, () => instance.close())
}
