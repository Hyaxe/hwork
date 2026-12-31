const { localKey } = require('./profiles.cjs')
const { Client, utils } = require('ssh2')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { request, closeTunnel } = require('./network.cjs')

async function credentials(row, ui, vault) {
  const label = row.username + ' @ ' + row.host + ':' + row.port
  if (row.auth === 'agent') {
    const agent =
      process.platform === 'win32' ? '\\\\.\\pipe\\openssh-ssh-agent' : process.env.SSH_AUTH_SOCK
    if (!agent) throw Error('Start the SSH agent first.')
    return { agent }
  }
  if (row.auth === 'password')
    return { password: await vault.get(row.id, 'SSH password for ' + label), tryKeyboard: true }
  const file = row.keyPath || (await ui.pick({ kind: 'file', title: 'Private key for ' + label }))
  if (!file) throw Error('Key selection cancelled.')
  let privateKey
  try {
    const local = localKey(file)
    const info = fs.lstatSync(local)
    if (!info.isFile() || info.size > 65536) throw Error()
    privateKey = fs.readFileSync(local)
  } catch {
    throw Error('Invalid key file. Choose a local regular file up to 64 KiB.')
  }
  const key = utils.parseKey(privateKey)
  if (key instanceof Error) {
    if (!/encrypt|passphrase/i.test(key.message)) throw Error('Invalid private key.')
    return { privateKey, passphrase: await vault.get(row.id, 'Private key passphrase for ' + label) }
  }
  if (!key.isPrivateKey()) throw Error('Invalid private key.')
  return { privateKey }
}
function connection(row, { ui, vault, pin, mismatch, closed, active }) {
  const client = new Client()
  let changed = false,
    declined = false,
    confirmed = null
  const session = {
    client,
    sessionId: crypto.randomUUID(),
    ready: false,
    closed: false,
    tunnels: new Map(),
    terms: new Map(),
    stop() {
      if (session.closed) return
      session.closed = true
      for (const tunnel of session.tunnels.values()) closeTunnel(tunnel)
      client.destroy()
      session.jump?.stop()
      active.delete(session)
      closed(session)
    },
    files: () => request((done) => client.sftp(done)),
    async start() {
      const auth = await credentials(row, ui, vault)
      const sock = session.jump
        ? await request((done) =>
            session.jump.client.forwardOut('127.0.0.1', 0, row.host, row.port, done)
          ).catch(() => {
            throw Error('SSH server unreachable through jump host.')
          })
        : undefined
      if (session.closed) {
        sock?.destroy()
        throw Error('Disconnected.')
      }
      if (auth.tryKeyboard)
        client.on('keyboard-interactive', (_, instructions, language, prompts, done) => {
          const simple =
            prompts.length === 1 &&
            !prompts[0].echo &&
            /^\s*(?:[^:\s]+['’]s\s+)?password\s*:?\s*$/i.test(prompts[0].prompt)
          done(simple ? [auth.password] : [])
        })
      try {
        await new Promise((resolve, reject) => {
          client.once('ready', resolve)
          client.on('banner', (text) => {
            session.banner = String(text)
              .slice(0, 8192)
              .replace(/[^\P{Cc}\n\t]/gu, '')
              .replace(/\n*$/, '\r\n')
              .replace(/(?<!\r)\n/g, '\r\n')
          })
          client.on('error', (error) => {
            reject(error)
            session.stop()
          })
          client.once('close', () => {
            reject(Error('Disconnected.'))
            session.stop()
          })
          client.connect({
            host: row.host,
            port: row.port,
            username: row.username,
            sock,
            ...auth,
            keepaliveInterval: 15000,
            readyTimeout: 60000,
            hostVerifier(key, done) {
              const fingerprint =
                'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
              if (row.fingerprint || confirmed) {
                changed = (row.fingerprint || confirmed) !== fingerprint
                if (changed && !session.closed) mismatch(fingerprint)
                return done(!session.closed && !changed)
              }
              ui.confirm({
                title: 'Verify the SSH host key',
                detail:
                  row.host +
                  ':' +
                  row.port +
                  '\n\n' +
                  fingerprint +
                  '\n\nCompare this fingerprint with the server administrator.',
                tone: 'danger',
                confirm: 'Trust and connect'
              })
                .then((ok) => {
                  declined = !ok
                  if (ok) confirmed = fingerprint
                  done(!session.closed && !!ok)
                })
                .catch(() => done(false))
            }
          })
        })
        if (session.closed) throw Error()
        if (!row.fingerprint) {
          if (!confirmed) throw Error()
          pin(row, confirmed)
        }
        session.ready = true
      } catch (error) {
        if (changed) throw Error('SSH host key changed. Connection refused.')
        if (declined) throw Error('Host key rejected.')
        if (
          error.level === 'client-authentication' ||
          /passphrase|privateKey|authentication methods/i.test(error.message)
        )
          throw Error('SSH sign-in refused.')
        throw Error('SSH server unreachable.')
      }
    }
  }
  active.set(session, row.id)
  return session
}
module.exports = { connection }
