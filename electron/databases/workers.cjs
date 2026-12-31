const path = require('node:path')
const { fork } = require('node:child_process')
function workers() {
  const idle = new Map(),
    children = new Set()
  function release(id) {
    const entry = idle.get(id)
    if (entry) {
      idle.delete(id)
      clearTimeout(entry.timer)
      entry.child.kill()
    }
  }
  function execute(input, signal) {
    return new Promise((resolve, reject) => {
      const env = { ELECTRON_RUN_AS_NODE: '1' }
      for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'PATH', 'SystemDrive'])
        if (process.env[name]) env[name] = process.env[name]
      const id = input.profile.id
      const entry = idle.get(id)
      if (entry) {
        idle.delete(id)
        clearTimeout(entry.timer)
      }
      const child =
        entry?.child ||
        fork(path.join(__dirname, 'runner.cjs'), [], {
          env,
          execArgv: ['--max-old-space-size=96', '--no-warnings'],
          windowsHide: true,
          stdio: ['ignore', 'ignore', 'ignore', 'ipc']
        })
      if (!entry) {
        children.add(child)
        child.once('exit', () => {
          children.delete(child)
          if (idle.get(id)?.child === child) {
            clearTimeout(idle.get(id).timer)
            idle.delete(id)
          }
        })
      }
      let complete = false
      const timeout = setTimeout(
        () => finish('Database request timed out. Check the server before retrying writes.'),
        input.plan.agent ? 12000 : 22000
      )
      const abort = () => finish('Cancelled. Check the server before retrying writes.')
      function finish(error, data, detail) {
        if (complete) return
        complete = true
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
        child.removeAllListeners('message')
        child.off('error', failed)
        child.off('exit', exited)
        if (error) {
          child.kill()
          reject(Object.assign(new Error(error), { detail }))
        } else {
          if (input.plan.keep)
            idle.set(id, { child, timer: setTimeout(() => release(id), 15000).unref() })
          resolve(data)
        }
      }
      signal.addEventListener('abort', abort, { once: true })
      child.once('message', ({ data, error, detail }) => finish(error, data, detail))
      const failed = () => finish('Database process failed to start.')
      const exited = () => finish('Database process exited unexpectedly. Reduce the result size.')
      child.once('error', failed)
      child.once('exit', exited)
      if (signal.aborted) return abort()
      child.send(input, (error) => {
        if (error) finish('Could not start database request.')
      })
    })
  }

  return {
    execute,
    release,
    close() {
      for (const id of idle.keys()) release(id)
      return Promise.all(
        [...children].map((child) => new Promise((resolve) => child.once('exit', resolve)))
      )
    }
  }
}
module.exports = { workers }
