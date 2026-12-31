const fs = require('node:fs')
const net = require('node:net')
const { createHash, createHmac, randomBytes } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const nonce = () => randomBytes(32).toString('hex')
const proof = (token, value) => createHmac('sha256', token).update(value).digest('hex')
const launch = ({ port, token }) => 'http://127.0.0.1:' + port + '/?token=' + token

async function acquire(root) {
  const key = createHash('sha256').update(fs.realpathSync.native(root)).digest('hex')
  const address = process.platform === 'win32' ? '\\\\.\\pipe\\hwork-' + key : '\0hwork-' + key
  const lock = net.createServer((s) => s.destroy())
  for (let i = 0; i < 200; i++) {
    try {
      await new Promise((resolve, reject) => {
        lock.once('error', reject)
        lock.listen(address, () => {
          lock.off('error', reject)
          resolve()
        })
      })
      return () => lock.close()
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err
      await delay(100)
    }
  }
  throw Error('Profile startup timed out.')
}
async function attach(file) {
  if (!fs.existsSync(file)) return
  let saved
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) return
    throw error
  }
  if (
    !saved ||
    !Number.isInteger(saved.port) ||
    saved.port < 1 ||
    saved.port > 65535 ||
    !Number.isInteger(saved.pid) ||
    saved.pid <= 0 ||
    !/^[a-f0-9]{64}$/.test(saved.token)
  )
    return
  const challenge = nonce()
  try {
    const response = await fetch('http://127.0.0.1:' + saved.port + '/_alive/' + challenge, {
      signal: AbortSignal.timeout(1800),
      redirect: 'error'
    })
    if (response.headers.get('x-hwork-proof') === proof(saved.token, challenge))
      return {
        attached: true,
        url: launch(saved),
        origin: 'http://127.0.0.1:' + saved.port,
        port: saved.port,
        close: async () => {}
      }
  } catch {}
  try {
    process.kill(saved.pid, 0)
  } catch (error) {
    if (error.code === 'ESRCH') return
  }
  throw Error('The profile owner is running but did not answer. Retry after it closes.')
}
module.exports = { acquire, attach, proof, launch, nonce }
