const crypto = require('node:crypto')
const net = require('node:net')
const path = require('node:path').posix
const { Readable, Writable } = require('node:stream')
const { Client, FTPError } = require('basic-ftp')

/** Sign-ins at once. A transfer holds one, and browsing goes on in another. */
const most = 3
const missing = () => Error('No such file.')

const fingerprintOf = (socket) => {
  const { raw } = socket.getPeerCertificate()
  if (!raw) throw Error('FTP certificate missing.')
  return 'SHA256:' + crypto.createHash('sha256').update(raw).digest('base64').replace(/=+$/, '')
}

/** Every data connection has to come from the machine that answered the sign-in. */
function guard(client, fingerprint) {
  const { ftp } = client
  const { get, set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ftp), 'dataSocket')
  Object.defineProperty(ftp, 'dataSocket', {
    get: () => get.call(ftp),
    set(socket) {
      set.call(ftp, socket)
      socket?.once('secureConnect', () => {
        if (!socket.isSessionReused() && fingerprintOf(socket) !== fingerprint)
          ftp.closeWithError(Error('FTP certificate changed during a transfer.'))
      })
    }
  })
}

/** Part of a file. It ends once the server confirms, so the connection is free again by then. */
function reader(client, file, { start = 0, end = Infinity } = {}) {
  let left = end - start + 1,
    finished = false,
    more = null
  const go = () => {
    const next = more
    more = null
    next?.()
  }
  const out = new Readable({
    read: go,
    destroy(error, done) {
      if (!finished) client.close()
      finished = true
      go()
      done(error)
    }
  })
  const sink = new Writable({
    write(chunk, encoding, done) {
      if (finished) return done()
      const part = chunk.length > left ? chunk.subarray(0, left) : chunk
      left -= part.length
      const room = !part.length || out.push(part)
      if (part.length < chunk.length) {
        // FTP has no way to ask for less than the rest of a file, other than hanging up.
        finished = true
        out.push(null)
        client.close()
        return done()
      }
      if (room) done()
      else more = done
    }
  })
  client.downloadTo(sink, file, start).then(
    () => {
      finished = true
      out.push(null)
    },
    (error) => finished || out.destroy(error)
  )
  return out
}

/** Answers the part of the ssh2 SFTP interface that files.cjs uses, so both share its rules and limits. */
function files(client, home, release) {
  const listings = new Map()
  let released = false
  function end() {
    if (released) return
    released = true
    release()
  }
  async function enter(folder) {
    try {
      await client.cd(folder)
    } catch (error) {
      if (error instanceof FTPError && !/denied|permission/i.test(error.message)) throw missing()
      throw error
    }
  }
  async function list(folder, commands) {
    await enter(folder)
    client.availableListCommands = [...commands]
    return client.list()
  }
  function attrs(entry) {
    const { permissions: p, modifiedAt } = entry
    return {
      size: entry.size,
      mtime: modifiedAt ? modifiedAt.getTime() / 1000 : undefined,
      mode: p ? (p.user << 6) | (p.group << 3) | p.world : undefined,
      isDirectory: () => entry.isDirectory,
      isFile: () => entry.isFile,
      isSymbolicLink: () => entry.isSymbolicLink
    }
  }
  /** Uses LIST, because some servers describe a link to a folder as a folder in MLSD. Deleting relies on it. */
  async function lstat(file) {
    if (file === '/')
      return { isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false }
    const folder = path.dirname(file)
    if (!listings.has(folder)) listings.set(folder, await list(folder, ['LIST -a', 'LIST', 'MLSD']))
    const entry = listings.get(folder).find((row) => row.name === path.basename(file))
    if (!entry) throw missing()
    return attrs(entry)
  }
  /** FTP replaces without asking. Nothing can close the gap between this look and the change. */
  async function vacant(file) {
    const taken = await lstat(file).then(
      () => true,
      (error) => {
        if (error.message !== missing().message) throw error
        return false
      }
    )
    if (taken) throw Error('Failure')
  }
  const actions = {
    lstat,
    async realpath(folder) {
      if (folder === '.') return home
      await enter(folder)
      return (await client.pwd()).replaceAll('""', '"')
    },
    readdir: async (folder) =>
      (await list(folder, client.rich)).map((entry) => ({ filename: entry.name, attrs: attrs(entry) })),
    async writeFile(file, text, { flag }) {
      if (flag === 'wx') await vacant(file)
      await client.uploadFrom(Readable.from([Buffer.from(text)]), file)
    },
    mkdir: (folder) => client.send('MKD ' + folder),
    async rename(from, to) {
      await vacant(to)
      await client.rename(from, to)
    },
    unlink: (file) => client.remove(file),
    rmdir: (folder) => client.send('RMD ' + folder)
  }
  return {
    ...Object.fromEntries(
      Object.entries(actions).map(([name, run]) => [
        name,
        (...args) => {
          const done = args.pop()
          run(...args).then((value) => done(null, value), done)
        }
      ])
    ),
    createReadStream: (file, part) => reader(client, file, part),
    /** Never replaces: every caller asks for a new file. */
    createWriteStream(file) {
      let source, sent
      return new Writable({
        construct(done) {
          vacant(file).then(() => {
            source = new Readable({
              read() {
                const next = source.more
                source.more = null
                next?.()
              }
            })
            sent = client.uploadFrom(source, file)
            sent.catch((error) => this.destroy(error))
            done()
          }, done)
        },
        write(chunk, encoding, done) {
          if (source.push(chunk)) done()
          else source.more = done
        },
        final(done) {
          source.push(null)
          sent.then(() => done(), done)
        },
        destroy(error, done) {
          if (error) client.close()
          done(error)
        }
      })
    },
    on() {},
    end,
    destroy() {
      client.close()
      end()
    }
  }
}

function ftpConnection(row, { ui, vault, pin, mismatch, closed, active }) {
  const clients = new Set(),
    idle = [],
    waiting = []
  let count = 0,
    limit = most,
    password,
    home,
    trusted = row.fingerprint
  const label = row.username + ' @ ' + row.host + ':' + row.port

  async function verify(client) {
    const socket = client.ftp.socket
    const fingerprint = fingerprintOf(socket)
    if (!socket.authorized && fingerprint !== trusted) {
      if (trusted) {
        if (!session.closed) mismatch(fingerprint)
        throw Error('FTP certificate changed. Connection refused.')
      }
      const ok = await ui.confirm({
        title: 'Verify the FTP server certificate',
        detail:
          row.host +
          ':' +
          row.port +
          '\n\n' +
          fingerprint +
          '\n\nNo known authority vouches for this certificate. Compare its fingerprint with the server administrator.',
        tone: 'danger',
        confirm: 'Trust and connect'
      })
      if (session.closed) throw Error('Disconnected.')
      if (!ok) throw Error('Certificate rejected.')
      pin(row, fingerprint)
      trusted = fingerprint
    }
    guard(client, fingerprint)
  }
  async function signIn() {
    const client = new Client(30000)
    clients.add(client)
    // The certificate is checked by verify(), before anything private is sent.
    const tls = {
      host: row.host,
      rejectUnauthorized: false,
      ...(net.isIP(row.host) ? {} : { servername: row.host })
    }
    try {
      try {
        if (row.security === 'implicit') await client.connectImplicitTLS(row.host, row.port, tls)
        else await client.connect(row.host, row.port)
      } catch {
        throw Error('FTP server unreachable.')
      }
      if (row.security === 'explicit')
        try {
          await client.useTLS(tls)
        } catch (error) {
          throw Error(
            error instanceof FTPError ? 'FTP encryption unavailable.' : 'FTP server unreachable.'
          )
        }
      if (row.security !== 'none') await verify(client)
      password ??= /^(anonymous|ftp)$/i.test(row.username)
        ? 'anonymous@'
        : await vault.get(row.id, 'FTP password for ' + label)
      if (session.closed) throw Error('Disconnected.')
      try {
        await client.sendIgnoringError('OPTS UTF8 ON')
        await client.login(row.username, password)
        await client.useDefaultSettings()
        home ??= (await client.pwd()).replaceAll('""', '"')
      } catch (error) {
        throw Error(
          error instanceof FTPError && error.code === 530
            ? 'FTP sign-in refused.'
            : error instanceof FTPError
              ? 'FTP server refused the connection.'
              : 'FTP server unreachable.'
        )
      }
      client.rich = client.availableListCommands
      return client
    } catch (error) {
      clients.delete(client)
      client.close()
      throw session.closed ? Error('Disconnected.') : error
    }
  }
  function drop(client) {
    clients.delete(client)
    client.close()
    count--
  }
  async function lease() {
    for (;;) {
      while (idle.length) {
        const client = idle.pop()
        // Servers hang up on quiet connections, which shows only when one is used.
        if (!client.closed && Date.now() - client.used > 15000)
          await client.send('NOOP').catch(() => client.close())
        if (!client.closed) return client
        drop(client)
      }
      if (session.closed) throw Error('Disconnected.')
      if (count < limit) {
        count++
        try {
          return await signIn()
        } catch (error) {
          count--
          if (!count || session.closed) {
            session.stop()
            throw error
          }
          // The server allows fewer connections than this. The open ones take turns.
          limit = count
        }
      }
      await new Promise((resolve) => waiting.push(resolve))
    }
  }
  function release(client) {
    client.used = Date.now()
    if (client.closed) drop(client)
    else idle.push(client)
    waiting.shift()?.()
  }
  const session = {
    sessionId: crypto.randomUUID(),
    ready: false,
    closed: false,
    tunnels: new Map(),
    terms: new Map(),
    async files() {
      const client = await lease()
      return files(client, home, () => release(client))
    },
    async start() {
      release(await lease())
      if (session.closed) throw Error('Disconnected.')
      session.ready = true
    },
    stop() {
      if (session.closed) return
      session.closed = true
      password = undefined
      for (const client of clients) client.close()
      for (const wake of waiting.splice(0)) wake()
      active.delete(session)
      closed(session)
    }
  }
  active.set(session, row.id)
  return session
}
module.exports = { ftpConnection }
