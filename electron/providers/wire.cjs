const { spawn } = require('node:child_process')
const path = require('node:path')
const { reason, ProviderError } = require('./errors.cjs')
function wire(o, args, sink, receive, extra = {}, pi = false) {
  const definition = require('./registry.cjs').definitions[o.index]
  const env = { ...process.env, ...definition?.env?.(), ...extra }
  if (definition?.omitEnv)
    for (const key of Object.keys(env))
      if (definition.omitEnv.includes(key.toUpperCase())) delete env[key]
  for (const key of ['NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'HWORK_SAMPLE_DIR']) delete env[key]
  const launch = require('../provider.cjs').invocation(o.exe, args, env)
  const child = (o.launch || spawn)(launch.command, launch.args, {
    cwd: o.folder,
    windowsHide: true,
    env,
    stdio: 'pipe',
    shell: false
  })
  let serial = 0,
    closed = false,
    buffer = '',
    auth = false,
    complaint = ''
  const pending = new Map()
  function close() {
    if (closed) return
    closed = true
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(Error('CLI closed'))
    }
    pending.clear()
    child.stdin.end()
    if (!child.pid || child.exitCode !== null) return
    if (process.platform === 'win32') {
      const killer = spawn(
        path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore' }
      )
      killer.on('error', () => child.kill())
    } else child.kill()
  }
  function fail() {
    if (closed) return
    close()
    sink({
      event: 'complete',
      step: 'Failed',
      lost: !auth,
      error: auth
        ? 'Sign in with ' + definition.login + '.'
        : complaint || 'Provider connection ended. Check the CLI version and configuration.'
    })
  }
  function write(value) {
    if (!closed) child.stdin.write(JSON.stringify(value) + '\n')
  }
  function rpc(method, params = {}, timeout = 30000) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(Error('CLI closed'))
      const id = pi ? 'hwork-' + ++serial : ++serial
      const timer = timeout ? setTimeout(fail, timeout) : null
      pending.set(id, { resolve, reject, timer })
      write(pi ? { id, type: method, ...params } : { jsonrpc: '2.0', method, id, params })
    })
  }
  child.on('error', fail).on('close', fail)
  child.stdin.on('error', fail)
  child.stderr.setEncoding('utf8').on('data', (data) => {
    if (/sign in|unauthorized|login|api.key/i.test(data)) auth = true
    const line = data.split('\n').findLast((x) => /^\s*(error|fatal)\b/i.test(x))
    if (line) complaint = reason(line, '')
  })
  child.stdout.setEncoding('utf8').on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n')
    buffer = lines.pop()
    if (buffer.length > 16000000) return fail()
    for (const line of lines) {
      if (closed) return
      if (definition?.authPrefix && line.startsWith(definition.authPrefix)) {
        auth = true
        return fail()
      }
      let value
      try {
        value = JSON.parse(line)
      } catch {
        continue
      }
      if (!value || typeof value !== 'object') continue
      const request = (pi ? value.type === 'response' : !value.method) && pending.get(value.id)
      if (request) {
        clearTimeout(request.timer)
        pending.delete(value.id)
        if (value.error || (pi && !value.success)) {
          auth ||= /sign in|unauthorized|login/i.test(value.error?.message)
          request.reject(new ProviderError(reason(value.error, 'The CLI rejected the request.')))
        } else request.resolve(pi ? value.data : value.result)
      } else
        try {
          receive(value)
        } catch {
          if (value.id != null) reject(value.id)
        }
    }
  })
  function reject(id) {
    write({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported request' } })
  }
  return {
    write,
    rpc,
    close,
    reject,
    fail,
    get closed() {
      return closed
    },
    reply: (id, result) => write({ jsonrpc: '2.0', id, result }),
    notify: (method, params) => write({ jsonrpc: '2.0', method, params })
  }
}
module.exports = { wire }
