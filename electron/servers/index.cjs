const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { createVault } = require('../vault.cjs')
const { profile, parseConfig } = require('./profiles.cjs')
const { connection } = require('./connection.cjs')
const { ftpConnection } = require('./ftp.cjs')
const { rdpConnection } = require('./rdp.cjs')
const { terminal, exec } = require('./channels.cjs')
const { stats } = require('./stats.cjs')
const { ControlError, control, bind, typed } = require('./control.cjs')
const desk = require('./desktop/control.cjs')
const { openTunnel, closeTunnel, port } = require('./network.cjs')
const { invoke, stat, listFiles, textFile, transfer, removeTree, remotePath } = require('./files.cjs')

const connections = { ssh: connection, sftp: connection, ftp: ftpConnection, rdp: rdpConnection }
/** What only a server with a shell can do. */
const shellOnly = ['exec', 'stats', 'terminal', 'bind', 'tunnel', 'logs']
/** SSH and SFTP show the same host key. */
const family = (row) => (row.protocol === 'sftp' ? 'ssh' : row.protocol)
const sameHost = (a, b) =>
  a.host === b.host && a.port === b.port && a.jumpId === b.jumpId && family(a) === family(b)
const sameLogin = (a, b) =>
  sameHost(a, b) &&
  a.protocol === b.protocol &&
  a.security === b.security &&
  a.username === b.username &&
  a.auth === b.auth &&
  a.keyPath === b.keyPath

/** What a changed identity is called where it is shown to the person. */
const identity = (row) => (family(row) === 'ssh' ? 'SSH host key' : 'certificate')

function createServers(root, { ui, vault, push = () => {}, desktopEngine } = {}) {
  const ownVault = !vault
  vault ??= createVault(root)
  const store = path.join(root, 'servers.json')
  fs.mkdirSync(root, { recursive: true })
  let saved = fs.existsSync(store)
    ? JSON.parse(fs.readFileSync(store, 'utf8')).map((row) => ({
        ...profile(row),
        revision: row.revision,
        id: row.id,
        fingerprint: row.fingerprint,
        forwards: row.forwards || []
      }))
    : []
  const active = new Map(),
    mismatches = new Map(),
    sessions = new Map(),
    jobs = new Map(),
    demo = new Map()
  const changed = () => push({ event: 'servers' })
  function persist(rows) {
    const temp = store + '.' + randomUUID()
    fs.writeFileSync(temp, JSON.stringify(rows), { flag: 'wx', mode: 0o600 })
    fs.renameSync(temp, store)
    saved = rows
    changed()
  }
  function find(id) {
    const row = saved.find((item) => item.id === id)
    if (!row) throw Error('Server not found.')
    return row
  }
  function update(id, fields) {
    persist(saved.map((row) => (row.id === id ? { ...row, ...fields } : row)))
  }
  function describe(row) {
    const session = sessions.get(row.id)
    return structuredClone({
      ...row,
      connected: !!session?.ready,
      sessionId: session?.ready ? session.sessionId : null,
      terminals: Array.from(session?.terms.values() || [], ({ id, chat }) =>
        chat ? { id, chat } : { id }
      ),
      chats: desk.describe(session),
      tunnels: Array.from(session?.tunnels.values() || [], ({ id, target, remotePort, localPort }) => ({
        id,
        target,
        remotePort,
        localPort
      }))
    })
  }
  function jumpHost(id) {
    const row = find(id)
    if (row.protocol !== 'ssh') throw Error('Choose an SSH server to go through.')
    return row
  }
  function stop(id) {
    for (const [s, key] of active) if (key === id) s.stop()
  }
  async function dial(row, visible = false, parent = null, draft = false, typed = null, size) {
    const id = row.id
    if (visible && sessions.has(id)) throw Error('Already connected or connecting.')
    const session = connections[row.protocol](row, {
      ui,
      visible,
      engine: desktopEngine,
      size,
      touched: (s) => desk.takeover(s, changed),
      active,
      vault: typed
        ? { get: () => typed.secret }
        : draft && vault.temporary
          ? { get: (_, label) => vault.temporary(label) }
          : demo.has(id)
            ? { get: () => demo.get(id) }
            : vault,
      mismatch: (fingerprint) => {
        if (!draft && row.fingerprint) mismatches.set(id, { fingerprint, revision: row.revision })
      },
      pin: (source, fingerprint) => {
        if (draft) return
        const current = find(id)
        if (current.fingerprint && current.fingerprint !== fingerprint) throw Error('Host key changed.')
        update(id, { fingerprint })
      },
      closed: (s) => {
        if (sessions.get(id) === s) {
          sessions.delete(id)
          changed()
        }
        parent?.stop()
      }
    })
    if (visible) sessions.set(id, session)
    try {
      if (row.jumpId) session.jump = await dial(jumpHost(row.jumpId), false, session)
      if (session.closed) {
        session.jump?.stop()
        throw Error('Disconnected.')
      }
      await session.start()
      if (!draft) mismatches.delete(id)
      return session
    } catch (error) {
      session.stop()
      throw error
    }
  }
  async function dispatch(action, data = {}, signal) {
    if (action === 'list') return saved.map(describe)
    if (action === 'import') {
      const file = path.join(os.homedir(), '.ssh', 'config')
      if (!fs.existsSync(file)) return []
      return parseConfig(fs.readFileSync(file, 'utf8'), os.userInfo().username)
    }
    if (action === 'save') {
      const old = data.id ? find(data.id) : null
      const row = profile({ ...old, ...data })
      const typed = row.auth === 'agent' ? null : data.credential
      row.revision = randomUUID()
      if (old) {
        row.id = old.id
        row.forwards = old.forwards
        if (sameHost(old, row)) row.fingerprint = old.fingerprint
      }
      for (let jump = row.jumpId; jump; jump = jumpHost(jump).jumpId)
        if (jump === row.id) throw Error('Circular jump host.')
      if (old && row.protocol !== 'ssh' && saved.some((other) => other.jumpId === old.id))
        throw Error('Other servers go through this one, so it has to stay an SSH server.')
      if (old) {
        const same = sameLogin(old, row)
        if (same) row.revision = old.revision
        else {
          stop(old.id)
          demo.delete(old.id)
          await vault.forget(old.id)
        }
        if (typed) await vault.put(old.id, typed)
        if (find(old.id) !== old) throw Error('Profile changed.')
        if (!same) {
          stop(old.id)
          mismatches.delete(old.id)
        }
        update(old.id, row)
      } else {
        if (typed) await vault.put(row.id, typed)
        persist([...saved, row])
      }
      return describe(row)
    }
    if (action === 'pickKey') return ui.pick({ kind: 'file', title: 'Choose a private key' })
    if (action === 'test' && data.profile) {
      const candidate = profile(data.profile)
      const old = data.profile.id ? find(data.profile.id) : null
      if (old && sameHost(old, candidate)) candidate.fingerprint = old.fingerprint
      if (old && sameLogin(old, candidate)) {
        ;(await dial(old, false, null, false, data.credential)).stop()
      } else {
        for (let jump = candidate.jumpId; jump; jump = find(jump).jumpId)
          if (jump === old?.id) throw Error('Circular jump host.')
        ;(await dial(candidate, false, null, true, data.credential)).stop()
      }
      return true
    }
    const row = find(data.id),
      id = row.id
    const session = sessions.get(id)
    if (action === 'trust') {
      const pending = mismatches.get(id)
      if (!pending || pending.revision !== row.revision || !row.fingerprint)
        throw Error('Connect again to check the current host key.')
      if (
        !(await ui.confirm({
          title: 'Replace the trusted ' + identity(row) + '?',
          detail:
            row.name +
            ' (' +
            row.host +
            ':' +
            row.port +
            ')\n\nOld: ' +
            row.fingerprint +
            '\nNew: ' +
            pending.fingerprint +
            '\n\nVerify the new fingerprint independently before trusting it.',
          tone: 'danger',
          confirm: family(row) === 'ssh' ? 'Trust new key' : 'Trust new certificate'
        }))
      )
        return false
      if (find(id) !== row || mismatches.get(id) !== pending)
        throw Error('Profile or host key changed. Try again.')
      stop(id)
      mismatches.delete(id)
      update(id, { fingerprint: pending.fingerprint, revision: randomUUID() })
      return true
    }
    if (['remove', 'disconnect', 'forget'].includes(action)) {
      stop(id)
      if (action !== 'disconnect') mismatches.delete(id)
      if (action === 'forget') update(id, { revision: randomUUID() })
      if (action === 'remove') {
        demo.delete(id)
        persist(saved.filter((r) => r.id !== id))
      }
      if (action !== 'disconnect') await vault.forget(id)
      return true
    }
    if (action === 'test') {
      ;(await dial(row)).stop()
      return true
    }
    if (action === 'connect' || action === 'reconnect') {
      if (action === 'reconnect') session?.stop()
      const live = await dial(row, true, null, false, null, data.size)
      try {
        if (row.protocol === 'ssh') await terminal(live, push)
        else if (row.protocol === 'sftp') {
          // A server without SFTP says so now and not in the first folder.
          const channel = await live.files().catch(() => {
            throw Error('SFTP unavailable.')
          })
          channel.end()
        }
        changed()
        return true
      } catch (error) {
        live.stop()
        throw error
      }
    }
    if (action === 'forgetForward') {
      update(id, { forwards: row.forwards.filter((t) => t.id !== data.tunnelId) })
      return true
    }
    const job = id + ':' + data.requestId
    if (action === 'cancel') {
      jobs.get(job)?.abort()
      return true
    }
    if (!session?.ready || session.closed) throw Error('Not connected.')
    if (row.protocol !== 'ssh' && shellOnly.includes(action))
      throw Error('This server has no terminal.')
    if (signal?.aborted) throw Error('Cancelled.')
    if (action === 'exec') {
      const key = data.requestId ? job : randomUUID()
      if (jobs.has(key)) throw Error('Duplicate command.')
      const controller = new AbortController()
      jobs.set(key, controller)
      try {
        return await exec(
          session,
          data,
          signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
        )
      } finally {
        jobs.delete(key)
      }
    }
    if (action === 'stats') return stats(session)
    if (action === 'terminal') return terminal(session, push)
    if (action === 'takeover') {
      if (row.protocol === 'rdp') desk.takeover(session, changed, true)
      return true
    }
    if (action === 'bind') {
      bind(session, data.thread, data.terminalId)
      changed()
      return true
    }
    if (['attach', 'input', 'resize', 'closeTerminal'].includes(action)) {
      const term = data.terminalId
        ? session.terms.get(data.terminalId)
        : session.terms.values().next().value
      if (!term) throw Error('Terminal not found.')
      if (action === 'attach') return { output: term.output }
      if (action === 'input') {
        if (
          typeof data.text !== 'string' ||
          data.text.length > 65536 ||
          term.stream.writableLength > 131072
        )
          throw Error('Input too long.')
        term.opening = false
        typed(term, data.text)
        await new Promise((resolve, reject) =>
          term.stream.write(data.text, (error) => (error ? reject(error) : resolve()))
        )
      } else if (action === 'resize') {
        term.rows = Math.min(port(data.rows), 500)
        term.cols = Math.min(port(data.cols), 1000)
        term.stream.setWindow(term.rows, term.cols, 0, 0)
      } else term.stream.close()
      return true
    }
    if (action === 'tunnel') {
      const tunnel = await openTunnel(session, data)
      if (data.save)
        update(id, { forwards: [...find(id).forwards, { ...tunnel, localPort: data.localPort }] })
      changed()
      return tunnel
    }
    if (action === 'untunnel') {
      const t = session.tunnels.get(data.tunnelId)
      if (t) {
        session.tunnels.delete(t.id)
        closeTunnel(t)
        changed()
      }
      return true
    }
    if (!session.files) throw Error('This server has no files.')
    const sftp = await session.files()
    const abort = () => sftp.destroy()
    signal?.addEventListener('abort', abort, { once: true })
    sftp.on('error', abort)
    try {
      if (signal?.aborted) throw Error('Cancelled.')
      if (action === 'files') return await listFiles(sftp, data.path)
      const file = remotePath(data.path)
      if (action === 'read' || action === 'logs') return await textFile(sftp, file, action === 'logs')
      if (action === 'upload' || action === 'download')
        return await transfer(sftp, file, action === 'upload', row.host, ui, data, (bytes, total) =>
          push({
            event: 'server-transfer',
            id,
            requestId: typeof data.requestId === 'string' ? data.requestId.slice(0, 128) : undefined,
            bytes,
            total
          })
        )
      if (action === 'write') {
        if (typeof data.text !== 'string' || Buffer.byteLength(data.text) > 131072)
          throw Error('Text limit is 128 KiB.')
        await invoke(sftp, 'writeFile', file, data.text, {
          mode: 0o600,
          flag: data.create ? 'wx' : 'w'
        })
      } else if (action === 'mkdir') await invoke(sftp, 'mkdir', file)
      else if (action === 'rename') await invoke(sftp, 'rename', file, remotePath(data.to))
      else if (action === 'delete') {
        if (
          file === '/' ||
          !(await ui.confirm({
            title: 'Delete this entry and all its contents?',
            detail: row.name + ' (' + row.host + ':' + row.port + ')\n' + file,
            tone: 'danger',
            confirm: 'Delete'
          }))
        )
          return false
        await removeTree(sftp, file)
      } else throw Error('Unknown server action.')
      return true
    } finally {
      signal?.removeEventListener('abort', abort)
      sftp.end()
    }
  }
  /** Terminal tools of a chat. Only the agent tools call this, after checking its grant. */
  dispatch.control = async (id, thread, name, args, signal) => {
    const session = sessions.get(id)
    if (!session?.ready || session.closed) throw new ControlError('This server is not connected.')
    return control(session, push, thread, name, args, signal)
  }
  /** One call of a chat to a remote desktop. Only the agent tools use this, and check its grant before `run`. */
  dispatch.prepare = (id, who, name, args) => {
    const session = sessions.get(id)
    if (!session?.ready || session.closed) throw new ControlError('This server is not connected.')
    return desk.prepare(session, who, name, args, { changed, folder: path.join(root, 'captures') })
  }
  /** A reply ended, so its chat no longer uses any desktop. */
  dispatch.finish = (turn) => {
    for (const session of sessions.values()) desk.finish(session, turn, changed)
  }
  dispatch.protocol = (id) => saved.find((row) => row.id === id)?.protocol
  /** A regular file for the interface to show, read in parts over a channel of its own. */
  dispatch.open = async (id, target) => {
    const session = sessions.get(id)
    if (!session?.ready || session.closed) throw Error('Not connected.')
    if (!session.files) throw Error('This server has no files.')
    const file = remotePath(target)
    const sftp = await session.files()
    sftp.on('error', () => sftp.destroy())
    try {
      const { size } = await stat(sftp, file)
      return { size, read: (part) => sftp.createReadStream(file, part), close: () => sftp.end() }
    } catch (error) {
      sftp.end()
      throw error
    }
  }
  /** Shows a remote desktop in one more window. Its pictures do not fit the requests of the protocol. */
  dispatch.desktop = (id, send) => {
    const session = sessions.get(id)
    if (!session?.ready || session.closed) throw Error('Not connected.')
    if (!session.view) throw Error('This server has no desktop.')
    return session.view(send)
  }
  dispatch.forward = async (id, target, remotePort, signal) => {
    const session = await dial(jumpHost(id))
    const close = () => session.stop()
    try {
      if (signal?.aborted) throw Error('Cancelled.')
      signal?.addEventListener('abort', close, { once: true })
      const tunnel = await openTunnel(session, { target, remotePort, localPort: 0 })
      return {
        port: tunnel.localPort,
        close,
        get closed() {
          return session.closed
        }
      }
    } catch (error) {
      close()
      throw error
    }
  }
  dispatch.seed = async (data, password, fingerprint, existing) => {
    const row = profile(data)
    row.fingerprint = fingerprint
    if (saved.some((r) => r.id === existing)) row.id = existing
    demo.set(row.id, password)
    persist([...saved.filter((r) => r.id !== row.id), row])
    return describe(row)
  }
  dispatch.close = () => {
    for (const session of active.keys()) session.stop()
    demo.clear()
    if (ownVault) vault.close()
  }
  return dispatch
}
module.exports = { createServers }
