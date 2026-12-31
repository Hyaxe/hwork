const fs = require('node:fs')
const path = require('node:path')
const { fork } = require('node:child_process')
const { channels } = require('./channels.cjs')
const { encode, decode } = require('./values.cjs')

const host = path.join(__dirname, 'engine/dist/host.cjs')
const clients = { postgres: 'pg', mariadb: 'maria' }
const clientOf = (engine) => clients[engine] || engine
const fileEngines = new Set(['sqlite', 'duckdb'])
const idleTime = 60000
const at = (value, keys) => keys.split('.').reduce((item, key) => item?.[key], value)

/** What the confirmation names, for actions that are not SQL. */
function subject(args) {
  if (!args || typeof args !== 'object') return ''
  const name = [
    'table',
    'view',
    'trigger',
    'routine',
    'func',
    'function',
    'scheduler',
    'sequence',
    'name'
  ]
    .map((key) => args[key])
    .find((value) => typeof value === 'string')
  const rows = Array.isArray(args.rows) ? args.rows.length + ' rows' : ''
  const target = args.pid
    ? 'Process ' + args.pid
    : [args.schema || args.database, name].filter(Boolean).join('.')
  return [target, rows, args.file && typeof args.file === 'string' ? args.file : '']
    .filter(Boolean)
    .join('\n')
}
const sentence = (channel) => {
  const words = channel.replaceAll('-', ' ')
  return words[0].toUpperCase() + words.slice(1)
}

/**
 * Keeps one process with the Antares engines and one session per connection.
 * The page names a saved connection. Host, password and tunnel are resolved here.
 */
function createEngine({ get, secret, servers, ui, push, verify, accountPassword }) {
  let child,
    serial = 0,
    closed = false,
    idle
  const pending = new Map(),
    sessions = new Map(),
    connecting = new Map(),
    files = new Set(),
    log = new Map()
  let queued = new Set(),
    flush

  function announce(id, state, extra) {
    push?.({ event: 'database-session', id, state, ...extra })
  }
  function record(entry, level) {
    if (!entry.uid || !sessions.has(entry.uid)) return
    const rows = log.get(entry.uid) || []
    rows.push({ level, text: entry.text, time: entry.time })
    if (rows.length > 300) rows.splice(0, rows.length - 300)
    log.set(entry.uid, rows)
    queued.add(entry.uid)
    flush ??= setTimeout(() => {
      flush = undefined
      for (const id of queued) push?.({ event: 'database-log', id })
      queued = new Set()
    }, 400)
  }
  function start() {
    clearTimeout(idle)
    if (child) return child
    if (!fs.existsSync(host)) throw Error('The database engine is not built. Run npm run build:engine.')
    const env = { ELECTRON_RUN_AS_NODE: '1' }
    // Entra sign-in and DuckDB extensions look for the user folder.
    for (const name of [
      'SystemRoot',
      'WINDIR',
      'TEMP',
      'TMP',
      'TMPDIR',
      'PATH',
      'SystemDrive',
      'USERPROFILE',
      'HOME',
      'HOMEDRIVE',
      'HOMEPATH',
      'APPDATA',
      'LOCALAPPDATA',
      'TZ',
      'LANG'
    ])
      if (process.env[name]) env[name] = process.env[name]
    const current = fork(host, [], {
      env,
      execArgv: ['--no-warnings'],
      serialization: 'advanced',
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    })
    child = current
    current.on('message', (message) => {
      if (message.id) {
        const entry = pending.get(message.id)
        pending.delete(message.id)
        entry?.resolve(message.result)
      } else if (message.event === 'query-log') record(message.data, 'query')
      else if (message.event === 'engine-error') record(message.data, 'error')
      else if (message.event === 'task-update')
        push?.({ event: 'database-task', task: encode(message.data) })
      else if (message.event === 'task-removed')
        push?.({ event: 'database-task-removed', id: message.data })
    })
    current.on('error', () => {})
    current.once('exit', () => {
      if (child !== current) return
      child = undefined
      for (const entry of pending.values())
        entry.reject(Error('The database engine stopped. Check the result before retrying.'))
      pending.clear()
      for (const id of [...sessions.keys()]) drop(id)
    })
    for (const file of files) current.send({ channel: 'allow-file', args: [file] })
    return current
  }
  function rest() {
    clearTimeout(idle)
    if (!child || sessions.size || connecting.size || pending.size) return
    idle = setTimeout(() => {
      if (!sessions.size && !connecting.size && !pending.size) stop()
    }, idleTime)
    idle.unref()
  }
  function stop() {
    const current = child
    child = undefined
    current?.kill()
  }
  function send(channel, ...args) {
    if (closed) return Promise.reject(Error('hwork is closing.'))
    return new Promise((resolve, reject) => {
      const id = ++serial
      pending.set(id, { resolve, reject })
      start().send({ id, channel, args }, (error) => {
        if (error && pending.delete(id)) reject(Error('The database engine is not available.'))
      })
    }).finally(rest)
  }
  async function ask(channel, ...args) {
    const result = await send(channel, ...args)
    if (result?.status === 'abort') throw Error('Cancelled.')
    if (result?.status === 'error')
      throw Error(String(result.response ?? 'Database action failed.').replace(/^(Error: )+/, ''))
    return result?.response
  }
  function drop(id) {
    const session = sessions.get(id)
    if (!session) return
    sessions.delete(id)
    log.delete(id)
    session.tunnel?.close()
    announce(id, 'closed')
  }

  /** Runs with the parameters of a saved connection, through its SSH server when it has one. */
  async function route(profile, password, signal) {
    const client = clientOf(profile.engine)
    let tunnel
    if (profile.serverId)
      tunnel = await servers.forward(profile.serverId, profile.host, profile.port, signal)
    const params = {
      uid: profile.id,
      name: profile.name,
      client,
      host: tunnel ? '127.0.0.1' : profile.host || '',
      port: tunnel ? tunnel.port : profile.port || 0,
      user: profile.user || '',
      password: profile.connString ? '' : password || '',
      connString: profile.connString ? password : undefined,
      database: profile.database || '',
      schema: profile.schema || '',
      databasePath: fileEngines.has(profile.engine) ? profile.file : profile.database || '',
      authType: profile.authType || undefined,
      domain: profile.domain || undefined,
      tenantId: profile.tenantId || undefined,
      ask: false,
      readonly: profile.readonly === true,
      singleConnectionMode: profile.singleConnection === true,
      showTableSize: profile.tableSize === true,
      ssl: profile.ssl === true,
      cert: profile.cert || undefined,
      key: profile.key || undefined,
      ca: profile.ca || undefined,
      ciphers: profile.ciphers || undefined,
      untrustedConnection: profile.untrusted === true,
      tlsServerName: tunnel ? profile.host : undefined,
      ssh: false
    }
    return { params, tunnel }
  }
  function connect(id) {
    if (connecting.has(id)) return connecting.get(id).work
    const controller = new AbortController()
    const work = (async () => {
      const profile = get(id)
      announce(id, 'connecting')
      let tunnel
      try {
        await verify(profile)
        const password = await secret(profile)
        if (controller.signal.aborted) throw Error('Cancelled.')
        const ready = await route(profile, password, controller.signal)
        tunnel = ready.tunnel
        const structure = await ask('connect', ready.params)
        if (controller.signal.aborted || closed) {
          await send('disconnect', id).catch(() => {})
          throw Error('Cancelled.')
        }
        sessions.set(id, { tunnel, client: ready.params.client, since: Date.now() })
        // Neither a missing extension nor a moved file keeps the connection from opening.
        const notes = []
        for (const name of profile.extensions || [])
          await ask('load-extension', { uid: id, name, canDownload: false }).catch((error) =>
            notes.push(error.message)
          )
        for (const { name, file } of profile.attached || [])
          await ask('attach-database', { uid: id, name, file }).catch((error) =>
            notes.push(error.message)
          )
        const version = await ask('get-version', id).catch(() => null)
        sessions.get(id).version = version
        announce(id, 'open')
        return { structure, version, notes }
      } catch (error) {
        sessions.delete(id)
        tunnel?.close()
        announce(id, 'closed', { error: error.message })
        throw error
      } finally {
        connecting.delete(id)
        rest()
      }
    })()
    connecting.set(id, { work, controller })
    return work
  }
  async function disconnect(id) {
    const attempt = connecting.get(id)
    if (attempt) {
      attempt.controller.abort()
      if (child) child.send({ channel: 'abort-connection', args: [id] })
    }
    if (!sessions.has(id)) return false
    drop(id)
    if (child) await send('disconnect', id).catch(() => {})
    return true
  }
  /** Reopens a session whose tunnel was closed. */
  async function ensure(id) {
    const session = sessions.get(id)
    if (session && !session.tunnel?.closed) return
    if (session) await disconnect(id)
    await connect(id)
  }

  /** Production asks before any change. Everything else asks before what cannot be undone. */
  async function approve(profile, channel, rule, args) {
    const production = profile.environment === 'production'
    const query =
      channel === 'raw-query' || (channel === 'explain-query' && args.analyze)
        ? args.query
        : args?.source?.query
    let title, detail
    if (typeof query === 'string') {
      const { reads, statements } = await ask('inspect-sql', {
        client: clientOf(profile.engine),
        query
      })
      const harmful = statements.filter((row) => row.destructive || row.noWhere)
      if (!harmful.length && (reads || !production)) return
      title = harmful.length
        ? (harmful[0].noWhere
            ? harmful[0].kind.toUpperCase() + ' every row'
            : sentence(harmful[0].kind)) +
          (harmful.length > 1 ? ' and ' + (harmful.length - 1) + ' more' : '') +
          ' on ' +
          profile.name +
          '?'
        : 'Run on ' + profile.name + '?'
      detail = query.slice(0, 20000)
    } else {
      if (!rule.ask && !(production && rule.write)) return
      title = sentence(channel) + ' on ' + profile.name + '?'
      detail = subject(args)
    }
    if (
      !(await ui?.confirm({
        title: title + (production ? ' This is production.' : ''),
        detail,
        confirm: 'Run',
        tone: 'danger'
      }))
    )
      throw Error('Cancelled.')
  }

  async function invoke(id, channel, input) {
    const rule = channels.get(channel)
    if (!rule) throw Error('Unknown database action.')
    const args = decode(input)
    for (const key of rule.files || []) {
      const file = at(args, key)
      if (file !== undefined && file !== null && !files.has(file))
        throw Error('Choose the file with Browse.')
    }
    if (rule.uid === 'none') return encode(await ask(channel, args))
    const profile = get(id)
    const target = args?.targetUid
    if (target !== undefined && target !== null && !args.newFile) get(target)
    // The copy and the attached database name other connections, never their parameters.
    if (args && typeof args === 'object' && 'connection' in args) throw Error('Attach a database file.')
    const written = channel === 'copy-schema' && target && !args.newFile ? get(target) : profile
    if (rule.write && written.readonly) throw Error(written.name + ' is read-only.')
    await approve(written, channel, rule, args)
    await ensure(id)
    if (channel === 'create-user' || channel === 'alter-user') {
      delete args.password
      if (args.setPassword) {
        args.password = await accountPassword(
          'New password for ' + args.user.name + ' on ' + profile.name
        )
        if (typeof args.password !== 'string') throw Error('Cancelled.')
      }
      delete args.setPassword
    }
    if (target && target !== id && !args.newFile) await ensure(target)
    if (rule.uid === 'value') return encode(await ask(channel, id))
    if (rule.uid === 'target') return encode(await ask(channel, { ...args, targetUid: target || id }))
    if (channel === 'raw-query') {
      const result = await send(channel, { ...args, uid: id })
      const failed = result?.status === 'error'
      return encode({
        results: failed ? [] : [result?.response ?? []].flat(),
        error: failed ? String(result.response).replace(/^(Error: )+/, '') : null,
        script: result?.script ?? null,
        openTransaction: result?.openTransaction === true
      })
    }
    return encode(await ask(channel, { ...args, uid: id }))
  }
  return {
    clientOf,
    connect,
    disconnect,
    invoke,
    status: (id) => (sessions.has(id) ? 'open' : connecting.has(id) ? 'connecting' : 'closed'),
    log: (id) => log.get(id) || [],
    allow(file) {
      files.add(file)
      if (child) child.send({ channel: 'allow-file', args: [file] })
    },
    chosen: (file) => files.has(file),
    /** Opens and closes a connection that is not saved. */
    async test(profile, password, signal) {
      const { params, tunnel } = await route(profile, password, signal)
      const abort = () => child?.send({ channel: 'abort-connection', args: [profile.id] })
      signal?.addEventListener('abort', abort, { once: true })
      try {
        await ask('test-connection', params)
        return true
      } finally {
        signal?.removeEventListener('abort', abort)
        tunnel?.close()
      }
    },
    create: (engine, file) =>
      ask('create-database-file', { client: clientOf(engine), databasePath: file }),
    close() {
      closed = true
      clearTimeout(idle)
      clearTimeout(flush)
      for (const { controller } of connecting.values()) controller.abort()
      for (const session of sessions.values()) session.tunnel?.close()
      sessions.clear()
      const current = child
      stop()
      for (const entry of pending.values()) entry.reject(Error('Cancelled.'))
      pending.clear()
      return current && new Promise((resolve) => current.once('exit', resolve))
    }
  }
}
module.exports = { createEngine, clientOf, fileEngines }
