const fs = require('node:fs')
const path = require('node:path')
const { execFile } = require('node:child_process')

async function visible(folder, items) {
  if (!items.length) return items
  const exe = (process.env.PATH || '')
    .split(path.delimiter)
    .filter((d) => path.isAbsolute(d))
    .map((d) => path.join(d, process.platform === 'win32' ? 'git.exe' : 'git'))
    .find((f) => fs.existsSync(f))
  if (!exe) return items
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^GIT_(?!CONFIG_GLOBAL$|CONFIG_NOSYSTEM$)/i.test(k))
  )
  env.GIT_NO_LAZY_FETCH = '1'
  return new Promise((resolve, reject) => {
    const child = execFile(
      exe,
      ['-c', 'core.fsmonitor=false', 'check-ignore', '-z', '--stdin'],
      { cwd: folder, env, windowsHide: true, maxBuffer: 16777216, timeout: 10000 },
      (error, stdout) => {
        if (error) {
          if ([1, 128, 'ENOENT'].includes(error.code)) return resolve(items)
          return reject(error)
        }
        const ignored = new Set(stdout.split('\0'))
        resolve(items.filter((item) => !ignored.has(item.path)))
      }
    )
    child.stdin.on('error', () => {})
    child.stdin.end(items.map((i) => i.path).join('\0') + '\0')
  })
}

async function recycle(file, directory) {
  if (process.platform !== 'win32')
    return directory ? fs.promises.rmdir(file) : fs.promises.unlink(file)
  const exe = path.join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  const script =
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::Delete" +
    (directory ? 'Directory' : 'File') +
    "($env:HWORK_DELETE_PATH,'OnlyErrorDialogs','SendToRecycleBin','ThrowException')"
  await require('node:util').promisify(execFile)(
    exe,
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ...process.env, HWORK_DELETE_PATH: file }, windowsHide: true, timeout: 30000 }
  )
}

function watchers(push) {
  const active = new Map()
  function stop(folder) {
    const entry = active.get(folder)
    if (!entry) return
    clearTimeout(entry.timer)
    entry.watcher.close()
    active.delete(folder)
  }
  return {
    watch(folder) {
      const current = active.get(folder)
      if (current) {
        current.count++
        return true
      }
      const entry = { count: 1 }
      entry.watcher = fs.watch(folder, { recursive: true, persistent: false }, (_, file) => {
        if (
          file?.split(path.sep).some((part) => ['.git', 'node_modules'].includes(part)) ||
          entry.timer
        )
          return
        entry.timer = setTimeout(() => {
          entry.timer = null
          push(folder)
        }, 150)
      })
      entry.watcher.on('error', () => stop(folder))
      active.set(folder, entry)
      return true
    },
    unwatch(folder) {
      const entry = active.get(folder)
      if (entry && !--entry.count) stop(folder)
      return true
    },
    close() {
      for (const folder of active.keys()) stop(folder)
    }
  }
}
module.exports = { visible, recycle, watchers }
