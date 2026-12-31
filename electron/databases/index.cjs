const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { workers } = require('./workers.cjs')
const { DatabaseSync } = require('node:sqlite')
const { plan, mutation, quote } = require('./query.cjs')
const { createEngine, fileEngines } = require('./engine.cjs')
const { encode } = require('./values.cjs')

function text(value, limit = 256) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0'))
    throw new Error('A required value is missing or too long.')
  return value.trim()
}

function identify(file) {
  if (!path.isAbsolute(file) || /^[/\\]{2}/.test(file))
    throw new Error('Choose a local absolute database file path.')
  const real = fs.realpathSync(file)
  const stat = fs.statSync(real, { bigint: true })
  if (!stat.isFile() || stat.nlink !== 1n || /^[/\\]{2}/.test(real))
    throw new Error('Choose a local database file without links.')
  return { file: real, identity: String(stat.dev) + ':' + String(stat.ino) }
}

const short = (value, limit = 256) =>
  typeof value === 'string' && value.trim() ? text(value, limit) : ''
/** Encryption is on unless the connection says otherwise. */
function security(input) {
  if (input.ssl === false) return { ssl: false }
  return {
    ssl: true,
    untrusted: input.untrusted === true,
    ca: short(input.ca, 4096),
    cert: short(input.cert, 4096),
    key: short(input.key, 4096),
    ciphers: short(input.ciphers, 1000)
  }
}
/** Databases and extensions that open with a DuckDB or SQLite connection. */
function additions(input) {
  const list = (value) => (Array.isArray(value) ? value.slice(0, 50) : [])
  return {
    attached: list(input.attached).map((row) => ({
      name: text(row?.name, 128),
      file: text(row?.file, 4096)
    })),
    extensions: list(input.extensions).map((name) => text(name, 128))
  }
}
const authTypes = ['', 'sql', 'ntlm', 'entra-default', 'entra-service-principal']
/** A saved password belongs to these fields. Changing one drops it. */
const target = [
  'engine',
  'host',
  'port',
  'database',
  'user',
  'serverId',
  'authType',
  'domain',
  'tenantId',
  'connString'
]
const sameTarget = (a, b) => target.every((key) => a[key] === b[key])
const unsecured = (profile) => fileEngines.has(profile.engine) || profile.authType === 'entra-default'
/** The isolated runner behind the chats knows fewer engines and sign-in methods than the interface. */
function runnable(profile) {
  if (
    ['duckdb', 'firebird'].includes(profile.engine) ||
    profile.connString ||
    (profile.authType || 'sql') !== 'sql'
  )
    throw Error('Chats cannot use this kind of connection yet. Open it in Databases.')
  return profile.engine === 'mariadb' ? { ...profile, engine: 'mysql' } : profile
}

function connection(input, root) {
  const id = randomUUID()
  const engine = input.engine
  const name = text(input.name, 100)
  const environment = input.environment || 'none'
  if (!['production', 'staging', 'dev', 'none'].includes(environment))
    throw Error('Invalid environment.')
  const profile = {
    id,
    name,
    engine,
    environment,
    folder: String(input.folder || '').slice(0, 100),
    history: input.history !== false,
    agentRead: input.agentRead === true,
    readonly: input.readonly === true,
    singleConnection: input.singleConnection === true
  }
  if (fileEngines.has(engine)) {
    Object.assign(profile, additions(input))
    if (input.scratch === true && engine === 'sqlite') {
      const file = path.join(root, id + '.sqlite')
      const db = new DatabaseSync(file)
      try {
        db.exec('PRAGMA user_version=1')
      } finally {
        db.close()
      }
      return { ...profile, ...identify(file), scratch: true }
    }
    const info = identify(text(input.file, 4096))
    const relative = path.relative(root, info.file)
    const local = /^[a-f0-9-]{36}\.(sqlite|duckdb)$/.test(relative)
    if (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep) && !local)
      throw new Error('Choose a file outside the application profile.')
    return { ...profile, ...info }
  }
  if (!['postgres', 'mysql', 'mariadb', 'mssql', 'firebird'].includes(engine))
    throw new Error('Unknown database engine.')
  if (!authTypes.includes(input.authType || '')) throw new Error('Unknown sign-in method.')
  Object.assign(profile, security(input), {
    schema: short(input.schema),
    tableSize: input.tableSize === true,
    authType: engine === 'mssql' ? input.authType || '' : '',
    domain: short(input.domain),
    tenantId: short(input.tenantId)
  })
  // The connection string is the secret: Windows asks for it and the profile only knows that it exists.
  if (input.connString === true) {
    if (engine !== 'postgres') throw new Error('Only PostgreSQL connects with a connection string.')
    return { ...profile, connString: true, serverId: null, host: '', port: 0, database: '', user: '' }
  }
  const host = text(input.host)
  if (!/^[\w.:-]+$/.test(host)) throw new Error('Enter a hostname or IP address.')
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535)
    throw new Error('Invalid port.')
  return {
    ...profile,
    serverId: input.serverId ? text(input.serverId) : null,
    host,
    port: input.port,
    // MySQL and MariaDB show every schema when no database is named.
    database: ['mysql', 'mariadb'].includes(engine)
      ? short(input.database)
      : text(input.database, 4096),
    user: profile.authType === 'entra-default' ? '' : text(input.user)
  }
}

const { library, page, exportRows } = require('./library.cjs')
const { definition } = require('./schema.cjs')
const { createVault } = require('../vault.cjs')
function createDatabases(root, { ui, servers, pickFile, vault, requestPassword, push } = {}) {
  fs.mkdirSync(root, { recursive: true })
  root = fs.realpathSync(root)
  const secrets = vault || createVault(root)
  const store = new DatabaseSync(path.join(root, 'database-catalog.sqlite'))
  store.exec(
    'PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS queries(id TEXT PRIMARY KEY, profile TEXT REFERENCES profiles(id) ON DELETE CASCADE, title TEXT, sql TEXT NOT NULL, time INTEGER NOT NULL);'
  )
  const lib = library(store),
    pool = workers(),
    sessions = new Map(),
    busy = new Map(),
    locked = new Set()
  const passwords = new Map()
  const get = (id) => {
    const record = store.prepare('SELECT data FROM profiles WHERE id=?').get(id)
    if (!record) throw Error('Connection not found.')
    return { environment: 'none', folder: '', history: true, ...JSON.parse(record.data) }
  }
  const engine = createEngine({
    get,
    servers,
    ui,
    push,
    verify,
    accountPassword: (label) => secrets.temporary(label),
    async secret(profile) {
      if (unsecured(profile)) return ''
      if (!passwords.has(profile.id)) unlock(profile.id, await password(profile))
      return passwords.get(profile.id)
    }
  })
  function verify(profile) {
    if (!profile.identity) return
    const now = identify(profile.file)
    if (profile.identity !== now.identity || profile.file !== now.file)
      throw Error('The database file was replaced. Add it again to confirm the new file.')
  }
  /** A file reaches the engine only after a dialog returned it. */
  function certificates(input, old) {
    for (const key of ['ca', 'cert', 'key'])
      if (input[key] && input[key] !== old?.[key] && !engine.chosen(input[key]))
        throw Error('Choose the certificate with Browse.')
    for (const { file } of Array.isArray(input.attached) ? input.attached : [])
      if (!old?.attached?.some((row) => row.file === file) && !engine.chosen(file))
        throw Error('Choose the database file with Browse.')
  }
  async function browse(options) {
    const file = pickFile ? await pickFile(options) : await ui.pick(options)
    if (file) engine.allow(file)
    return file || null
  }
  /** Identifies the database behind a profile, including the SSH server that leads to it. */
  async function endpoints() {
    const rows = servers ? await servers('list') : []
    const route = (id, depth = 0) => {
      const row = rows.find((s) => s.id === id)
      if (!row) return id ? 'missing' : ''
      return [row.username, row.host, row.port, depth < 16 ? route(row.jumpId, depth + 1) : ''].join(
        '|'
      )
    }
    return (p) =>
      createHash('sha256')
        .update(
          JSON.stringify(
            fileEngines.has(p.engine)
              ? [p.file, p.identity]
              : [p.engine, p.host, p.port, p.database, p.user, route(p.serverId)]
          )
        )
        .digest('hex')
        .slice(0, 24)
  }
  async function list() {
    const endpoint = await endpoints()
    return store
      .prepare('SELECT id FROM profiles ORDER BY rowid')
      .all()
      .map(({ id }) => {
        const { identity, ...profile } = get(id)
        return {
          ...profile,
          endpoint: endpoint({ ...profile, identity }),
          unlocked: unsecured(profile) || passwords.has(id),
          state: engine.status(id),
          session: sessions.get(id) || null
        }
      })
  }
  function save(profile) {
    store.prepare('UPDATE profiles SET data=? WHERE id=?').run(JSON.stringify(profile), profile.id)
  }
  async function password(profile) {
    const { id, user, host, port, database } = profile
    if (passwords.has(id)) return passwords.get(id)
    const value =
      !vault && requestPassword
        ? await requestPassword(profile)
        : await secrets.get(
            id,
            profile.connString
              ? 'Connection string of ' + profile.name
              : 'Password for ' + user + ' @ ' + host + ':' + port + ' / ' + database
          )
    if (typeof value !== 'string') throw Error('Unlock cancelled.')
    return value
  }
  /** The saved password of the connection a form started from, while it still signs in to the same place. */
  async function inherited(input, profile) {
    if (!input.source || input.credential) return
    const from = get(text(input.source, 100))
    if (sameTarget(from, profile)) return password(from)
  }
  function unlock(id, value) {
    passwords.set(id, value)
    sessions.set(id, randomUUID())
    locked.delete(id)
  }
  async function handle(action, input = {}, signal, authorize) {
    if (action === 'list') return list()
    if (action === 'pick') return browse({ kind: 'file', title: 'Open database file' })
    if (action === 'browse') {
      const extensions = Array.isArray(input.extensions)
        ? input.extensions.filter((e) => /^\w{1,12}$/.test(e))
        : []
      return browse({
        kind: input.save === true ? 'save' : 'file',
        title: short(input.title, 100) || 'Choose a file',
        name: short(input.name, 200) || undefined,
        extensions: extensions.length ? extensions : undefined
      })
    }
    if (action === 'create') {
      if (!fileEngines.has(input.engine)) throw Error('Only SQLite and DuckDB create database files.')
      const extension = input.engine === 'sqlite' ? 'sqlite' : 'duckdb'
      const file = await browse({
        kind: 'save',
        title: 'New ' + (input.engine === 'sqlite' ? 'SQLite' : 'DuckDB') + ' database',
        name: 'database.' + extension
      })
      if (!file) return null
      if ((await engine.create(input.engine, file)) === 'exists')
        throw Error('That file already exists. Open it or choose another name.')
      return file
    }
    if (action === 'search') return lib.search(input.text)
    if (action === 'test' && !input.id) {
      certificates(input)
      const profile = connection({ ...input, name: 'Connection test', scratch: false }, root)
      const controller = new AbortController()
      if (busy.size >= 2) throw Error('A database request is already running.')
      busy.set(profile.id, controller)
      try {
        let secret
        if (!unsecured(profile)) {
          if (profile.serverId && !(await servers('list')).some((s) => s.id === profile.serverId))
            throw Error('SSH server not found.')
          secret = input.credential?.secret ?? (await inherited(input, profile))
          secret ??= requestPassword
            ? await requestPassword(profile)
            : await secrets.temporary(
                profile.connString
                  ? 'Connection string to test'
                  : 'Password for ' +
                      profile.user +
                      ' @ ' +
                      profile.host +
                      ':' +
                      profile.port +
                      ' / ' +
                      profile.database
              )
          if (typeof secret !== 'string' || controller.signal.aborted) throw Error('Cancelled.')
        }
        return await engine.test(profile, secret, controller.signal)
      } finally {
        busy.delete(profile.id)
      }
    }
    if (action === 'engine') {
      if (typeof input.channel !== 'string') throw Error('Unknown database action.')
      const result = await engine.invoke(
        typeof input.id === 'string' ? input.id : '',
        input.channel,
        input.args
      )
      if (input.channel === 'raw-query' && input.args?.history !== false && get(input.id).history) {
        const sql = typeof input.args.historySql === 'string' ? input.args.historySql : input.args.query
        if (typeof sql === 'string') lib.record(input.id, sql)
      }
      return result
    }
    if (action === 'add') {
      certificates(input)
      const id = input.engine === 'duckdb' && input.scratch === true ? randomUUID() : null
      if (id) {
        const file = path.join(root, id + '.duckdb')
        await engine.create('duckdb', file)
        input = { ...input, file }
      }
      const profile = connection(input, root)
      if (id) Object.assign(profile, { id, scratch: true })
      if (profile.serverId && !(await servers('list')).some((s) => s.id === profile.serverId))
        throw Error('SSH server not found.')
      if (!unsecured(profile)) {
        if (input.credential) await secrets.put(profile.id, input.credential)
        unlock(
          profile.id,
          input.credential?.secret ?? (await inherited(input, profile)) ?? (await password(profile))
        )
      }
      store.prepare('INSERT INTO profiles VALUES(?,?)').run(profile.id, JSON.stringify(profile))
      return (await list()).find((p) => p.id === profile.id)
    }
    const id = text(input.id, 100),
      saved = get(id)
    let profile = saved
    if (action === 'connect') {
      try {
        return encode(await engine.connect(id))
      } catch (error) {
        // A remembered password that the server rejects must not be offered again.
        if (
          /password authentication failed|access denied for user|login failed|user name and password are not defined/i.test(
            error.message
          )
        ) {
          passwords.delete(id)
          if (!requestPassword) await secrets.forget(id)
        }
        throw error
      }
    }
    if (action === 'disconnect') return engine.disconnect(id)
    if (action === 'log') return engine.log(id)
    if (action === 'cancel') {
      const current = busy.get(id)
      if (!current || (input.request && input.request !== current.request)) return false
      current.abort()
      return true
    }
    if (['delete', 'lock', 'edit'].includes(action)) {
      let next, typed
      if (action === 'edit') {
        if (input.engine && input.engine !== profile.engine) throw Error('Choose the same engine.')
        certificates(input, profile)
        next = {
          ...connection({ ...profile, ...input, file: profile.file, scratch: false }, root),
          id,
          scratch: profile.scratch
        }
        if (profile.identity && profile.identity !== next.identity)
          throw Error('The database file was replaced.')
        if (next.serverId && !(await servers('list')).some((s) => s.id === next.serverId))
          throw Error('SSH server not found.')
        if (!unsecured(next)) typed = input.credential
      }
      busy.get(id)?.abort()
      const cosmetic = new Set(['name', 'environment', 'folder', 'history', 'agentRead'])
      if (
        !next ||
        typed ||
        Object.keys({ ...profile, ...next }).some(
          (k) => !cosmetic.has(k) && JSON.stringify(profile[k]) !== JSON.stringify(next[k])
        )
      )
        await engine.disconnect(id)
      pool.release(id)
      sessions.set(id, randomUUID())
      if (!next || !sameTarget(profile, next)) {
        passwords.delete(id)
        locked.add(id)
        await secrets.forget(id)
      }
      if (typed) {
        await secrets.put(id, typed)
        unlock(id, typed.secret)
      }
      if (action === 'delete') {
        store.prepare('DELETE FROM profiles WHERE id=?').run(id)
        sessions.delete(id)
        locked.delete(id)
      }
      if (next) {
        store.prepare('DELETE FROM schemas WHERE profile=?').run(id)
        save(next)
        return (await list()).find((p) => p.id === id)
      }
      return true
    }
    if (action === 'history') {
      save({ ...profile, history: input.enabled === true })
      return true
    }
    if (action === 'library') return lib.rows(id)
    if (action === 'save') return lib.save(id, input)
    if (action === 'forget') {
      store.prepare('DELETE FROM queries WHERE profile=? AND id=?').run(id, text(input.key))
      return true
    }
    if (action === 'clearHistory') {
      store.prepare('DELETE FROM queries WHERE profile=? AND title IS NULL').run(id)
      return true
    }
    if (action === 'export') return exportRows(input, ui)
    if (
      ![
        'run',
        'read',
        'schema',
        'test',
        'unlock',
        'insert',
        'update',
        'deleteRow',
        'ddl',
        'apply'
      ].includes(action)
    )
      throw Error('Unsupported database action.')
    if (action !== 'unlock') profile = runnable(saved)
    if (busy.has(id) || busy.size >= 2)
      throw Error('A database request is already running. Try again shortly.')
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal?.addEventListener('abort', abort, { once: true })
    controller.request = input.request
    busy.set(id, controller)
    let tunnel
    const check = () => {
      if (controller.signal.aborted || signal?.aborted) throw Error('Cancelled.')
    }
    try {
      check()
      if (unsecured(profile)) verify(profile)
      else if (!passwords.has(id)) {
        if (locked.has(id) && !['unlock', 'test'].includes(action))
          throw Error('Unlock the database connection first.')
        const value = await password(profile)
        check()
        unlock(id, value)
      }
      if (action === 'unlock') return true
      if (input.endpoint !== undefined && input.endpoint !== (await endpoints())(profile))
        throw Error(
          'This connection now points to another database. Discard these changes and load the table again.'
        )
      check()
      let batch
      if (['insert', 'update', 'deleteRow', 'ddl', 'apply'].includes(action)) {
        const table = lib
          .tables(id)
          .find((t) => t.name === input.table && t.schema === (input.schema || ''))
        if (!table) throw Error('Refresh the schema first.')
        if (action === 'ddl' && profile.engine === 'mysql') {
          input = { sql: 'SHOW CREATE ' + table.kind.toUpperCase() + ' ' + quote(table.name, 'mysql') }
        } else if (action === 'ddl') return definition(profile.engine, table)
        else {
          if (table.kind !== 'table') throw Error('Choose a table.')
          if (action === 'apply') {
            if (!Array.isArray(input.changes) || !input.changes.length || input.changes.length > 5000)
              throw Error('Submit 1 to 5000 changes.')
            batch = input.changes.map((change, i) => {
              try {
                if (!['insert', 'update', 'deleteRow'].includes(change?.action))
                  throw Error('Invalid row action.')
                const { sql, params } = mutation(profile.engine, change.action, table, change)
                return plan(profile, 'run', sql, true, params)
              } catch (error) {
                throw Object.assign(Error('Change ' + (i + 1) + ': ' + error.message), {
                  detail: { change: i + 1 }
                })
              }
            })
          } else input = { ...input, ...mutation(profile.engine, action, table, input), write: true }
        }
      }
      const query = batch
        ? { batch, write: true, max: 0, table: input.table }
        : plan(
            profile,
            action === 'test' ? 'run' : action === 'schema' || action === 'read' ? action : 'run',
            action === 'test' ? 'SELECT 1' : input.sql,
            action !== 'test' && input.write,
            input.params
          )
      if (signal && action === 'run') {
        query.agent = true
        query.max = 100
      }
      if (query.write && profile.readonly) throw Error('This connection is read-only.')
      if (query.write && (batch || query.destructive || profile.environment === 'production')) {
        if (
          !(await Promise.race([
            new Promise((resolve) =>
              controller.signal.addEventListener('abort', () => resolve(false), { once: true })
            ),
            ui?.confirm({
              title: batch
                ? 'Save ' +
                  batch.length +
                  ' changes to ' +
                  profile.name +
                  ' (' +
                  profile.environment +
                  ')?'
                : 'Execute SQL on ' + profile.name + '?',
              detail: batch
                ? input.table + '\n' + JSON.stringify(input.changes)
                : input.sql + '\n' + JSON.stringify(input.params || {}),
              confirm: 'Execute',
              tone: 'danger',
              signal: controller.signal
            })
          ]))
        )
          throw Error('Cancelled.')
      }
      check()
      if (authorize) await authorize()
      if (profile.serverId) {
        tunnel = await servers.forward(profile.serverId, profile.host, profile.port, controller.signal)
        query.tunnel = tunnel.port
        if (authorize) await authorize()
      }
      check()
      query.keep = profile.engine === 'sqlite' && !query.write && !query.agent && !signal
      if (!query.keep) pool.release(id)
      const start = Date.now()
      const result = await pool.execute(
        { profile, plan: query, password: passwords.get(id) },
        controller.signal
      )
      check()
      if (action === 'ddl') return result.rows[0][1]
      if (action === 'test') return true
      if (query.write && ['CREATE', 'ALTER', 'DROP'].includes(query.first))
        store.prepare('DELETE FROM schemas WHERE profile=?').run(id)
      if (action === 'schema')
        store
          .prepare('INSERT OR REPLACE INTO schemas VALUES(?,?)')
          .run(id, JSON.stringify(result.tables))
      if (action === 'run' && !query.write && !signal && profile.history && input.history !== false)
        lib.record(id, input.sql)
      return {
        ...(action === 'schema' ? { ...result, total: result.rows.length } : page(result, input)),
        elapsed: Date.now() - start
      }
    } finally {
      signal?.removeEventListener('abort', abort)
      tunnel?.close()
      busy.delete(id)
    }
  }
  handle.close = () => {
    for (const controller of busy.values()) controller.abort()
    const done = Promise.all([pool.close(), engine.close()])
    passwords.clear()
    if (!vault) secrets.close()
    store.close()
    return done
  }
  return handle
}
module.exports = { createDatabases }
