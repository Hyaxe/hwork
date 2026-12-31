const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')

function windows(script, input = '') {
  if (process.platform !== 'win32') throw Error('Windows credentials are unavailable.')
  const executable = path.join(
    process.env.SystemRoot,
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )
  return new Promise((resolve, reject) => {
    const child = execFile(
      executable,
      [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64')
      ],
      {
        cwd: process.env.SystemRoot,
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 1 << 20
      },
      (error, out) => {
        if (error) return reject(Error('Windows credential operation failed.'))
        resolve(out.trim())
      }
    )
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

function dpapi(method, value) {
  return windows(
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
      method +
      '($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))',
    value
  )
}
function windowsStore(root) {
  const dir = path.join(root, 'vault')
  const file = (key) => path.join(dir, createHash('sha256').update(key).digest('hex'))
  return {
    async get(key) {
      if (!fs.existsSync(file(key))) return
      return Buffer.from(
        await dpapi('Unprotect', fs.readFileSync(file(key), 'utf8')),
        'base64'
      ).toString()
    },
    async set(key, value) {
      const sealed = await dpapi('Protect', Buffer.from(value).toString('base64'))
      fs.mkdirSync(dir, { recursive: true })
      const temp = file(key) + randomUUID()
      fs.writeFileSync(temp, sealed, { flag: 'wx', mode: 0o600 })
      fs.renameSync(temp, file(key))
    },
    delete(key) {
      fs.rmSync(file(key), { force: true })
    }
  }
}
/**
 * Holds passwords in memory and, when remembered, sealed for the Windows user.
 * `prompt(label, { temporary, signal })` asks the person and resolves to `{ secret, remember }` or null.
 */
function createVault(root, { store = windowsStore(root), prompt: ask = async () => null } = {}) {
  const memory = new Map(),
    pending = new Map()
  let closed = false
  async function get(key, label) {
    if (closed) throw Error('Vault closed.')
    if (memory.has(key)) return memory.get(key)
    if (pending.has(key)) throw Error('Credential request already open.')
    const nonce = new AbortController()
    pending.set(key, nonce)
    function validate() {
      if (pending.get(key) !== nonce || closed) throw Error('Credential request cancelled.')
    }
    try {
      let secret = await store.get(key)
      validate()
      if (secret == null) {
        const answer = await ask(label, { signal: nonce.signal })
        validate()
        if (typeof answer?.secret !== 'string') throw Error('Unlock cancelled.')
        secret = answer.secret
        if (answer.remember) {
          await store.set(key, secret)
          if (pending.get(key) !== nonce || closed) {
            await store.delete(key)
            validate()
          }
        }
      }
      memory.set(key, secret)
      return secret
    } finally {
      if (pending.get(key) === nonce) pending.delete(key)
    }
  }
  function cancel(key) {
    pending.get(key)?.abort()
    pending.delete(key)
  }
  return {
    get,
    /** Keeps a password the person typed in a form. */
    async put(key, { secret, remember }) {
      if (closed) throw Error('Vault closed.')
      cancel(key)
      if (remember) await store.set(key, secret)
      else await store.delete(key)
      if (closed) throw Error('Vault closed.')
      memory.set(key, secret)
    },
    temporary: async (label) => (await ask(label, { temporary: true }))?.secret,
    has: (key) => memory.has(key),
    async forget(key) {
      cancel(key)
      memory.delete(key)
      await store.delete(key)
    },
    close() {
      closed = true
      for (const key of [...pending.keys()]) cancel(key)
      memory.clear()
    }
  }
}
module.exports = { createVault, windowsStore }
