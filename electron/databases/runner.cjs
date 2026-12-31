function result(plan) {
  const rows = []
  const columns = [],
    types = []
  let budget = plan.agent ? 64_000 : 2_000_000
  let truncated = false
  function shorten(value) {
    if (value === null || typeof value === 'boolean' || typeof value === 'number') return value
    if (value instanceof Date) {
      const text = value.toISOString()
      const rest = Math.round((value.nanosecondsDelta || 0) * 1e7)
      return rest ? text.slice(0, -1) + String(rest).padStart(4, '0') + 'Z' : text
    }
    if (value instanceof Uint8Array) return '[' + value.length + ' bytes]'
    if (
      typeof value === 'bigint' &&
      value >= Number.MIN_SAFE_INTEGER &&
      value <= Number.MAX_SAFE_INTEGER
    )
      return Number(value)
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
    const limit = plan.agent ? 1024 : 8192
    if (text.length <= limit) return text
    truncated = true
    return text.slice(0, limit) + '…'
  }
  return {
    fields(names, kinds = []) {
      types.push(...names.map((_, i) => kinds[i] || 'unknown'))
      if (names.length > 256 || names.some((x) => x.length > 512))
        throw new Error('Select fewer or shorter columns.')
      columns.push(...names)
      budget -= Buffer.byteLength(JSON.stringify(columns))
      if (budget < 0) throw new Error('Column names exceed the result limit.')
    },
    row(values) {
      if (rows.length >= plan.max) {
        truncated = true
        return false
      }
      const row = values.map(shorten)
      budget -= Buffer.byteLength(JSON.stringify(row)) + 1
      if (budget < 0) {
        truncated = true
        return false
      }
      rows.push(row)
      return true
    },
    finish(affected = 0) {
      return {
        columns,
        rows,
        truncated,
        affected,
        types: types.map((kind, i) =>
          kind === 'unknown' && rows[0]?.[i] != null ? typeof rows[0][i] : kind
        )
      }
    }
  }
}

let cached
async function executePlan(engine, plan, run, tx) {
  if (plan.batch) {
    const command = (text, values = []) => run({ ...plan, text, values }, result({ ...plan, max: 1 }))
    if (engine === 'mysql') {
      const info = await command(
        'SELECT ENGINE FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?',
        [plan.table]
      )
      if (info.rows[0]?.[0] !== 'InnoDB') throw Error('Batch changes require InnoDB.')
    }
    if (!tx) await command(engine === 'mysql' ? 'START TRANSACTION' : 'BEGIN')
    try {
      for (const [i, step] of plan.batch.entries()) {
        try {
          const data = await run(step, result(step))
          if (data.affected !== 1) throw Error('Expected one matching row. Refresh the table.')
        } catch (error) {
          throw Object.assign(error, { change: i + 1 })
        }
      }
      if (tx) await tx.commit()
      else await command('COMMIT')
      return result(plan).finish(plan.batch.length)
    } catch (error) {
      try {
        if (tx) await tx.rollback()
        else await command('ROLLBACK')
      } catch {}
      throw error
    }
  }
  if (plan.schema)
    return require('./schema.cjs').schema(engine, (text) =>
      run({ ...plan, text, values: [], max: 3001 }, result({ ...plan, max: 3001 }))
    )
  return run(plan, result(plan))
}
async function sqlite(profile, plan) {
  const { DatabaseSync } = require('node:sqlite')
  const fs = require('node:fs')
  function verifyFile() {
    const info = fs.lstatSync(profile.file, { bigint: true })
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      fs.realpathSync(profile.file) !== profile.file ||
      String(info.dev) + ':' + String(info.ino) !== profile.identity
    )
      throw new Error('SQLite file identity changed while opening the connection.')
  }
  verifyFile()
  const conn =
    cached ||
    new DatabaseSync(profile.file, {
      readOnly: !plan.write,
      allowExtension: false,
      allowCreate: false
    })
  try {
    verifyFile()
    conn.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=3000; PRAGMA temp_store=MEMORY;')
    if (!plan.write) conn.exec('PRAGMA query_only=ON')
    if (plan.keep) cached = conn
    return await executePlan('sqlite', plan, (plan, out) => {
      const stmt = conn.prepare(plan.text)
      stmt.setReadBigInts(true)
      stmt.setReturnArrays(true)
      const fields = stmt.columns()
      out.fields(
        fields.map((x) => x.name),
        fields.map((x) => x.type)
      )
      if (!fields.length) return out.finish(Number(stmt.run(...plan.values).changes))
      for (const row of stmt.iterate(...plan.values)) if (!out.row(row)) break
      return out.finish(
        plan.write && !plan.read ? Number(conn.prepare('SELECT changes() n').get().n) : 0
      )
    })
  } finally {
    if (!plan.keep) conn.close()
  }
}

/** The certificate files belong to the saved connection. The page chose them in a dialog. */
function tls(profile) {
  if (profile.ssl === false) return
  const read = (file) => (file ? fs.readFileSync(file) : undefined)
  return {
    rejectUnauthorized: profile.untrusted !== true,
    ca: read(profile.ca),
    cert: read(profile.cert),
    key: read(profile.key),
    ciphers: profile.ciphers || undefined
  }
}

async function postgres(options, plan, secure) {
  const { Client, types } = require('pg')
  // JavaScript dates drop microseconds, which would make two keys look the same.
  const { DATE, TIME, TIMETZ, TIMESTAMP, TIMESTAMPTZ } = types.builtins
  for (const type of [DATE, TIME, TIMETZ, TIMESTAMP, TIMESTAMPTZ])
    types.setTypeParser(type, (text) => text)
  const stream = plan.tunnel ? new (require('node:net').Socket)() : undefined
  if (stream)
    stream.connect = () =>
      require('node:net').Socket.prototype.connect.call(stream, plan.tunnel, '127.0.0.1')
  const conn = new Client({
    stream,
    ...options,
    connectionTimeoutMillis: 8000,
    statement_timeout: 12000,
    ssl: secure || false
  })
  conn.on('error', () => {})
  try {
    await conn.connect()
    if (!plan.write) await conn.query('BEGIN READ ONLY')
    return await executePlan('postgres', plan, async (plan, out) => {
      const data = await conn.query({
        text: plan.text,
        values: plan.values,
        rowMode: 'array',
        queryMode: 'extended'
      })
      const names = Object.fromEntries(
        Object.entries(require('pg').types.builtins).map(([k, v]) => [v, k])
      )
      out.fields(
        data.fields.map((f) => f.name),
        data.fields.map((f) => names[f.dataTypeID] || String(f.dataTypeID))
      )
      for (const values of data.rows) if (!out.row(values)) break
      return out.finish(data.command === 'SELECT' ? 0 : data.rowCount)
    })
  } finally {
    await conn.end().catch(() => {})
  }
}

async function mysql(options, plan, secure) {
  const driver = require('mysql2/promise')
  const conn = await driver.createConnection({
    ...options,
    stream: plan.tunnel ? require('node:net').connect(plan.tunnel, '127.0.0.1') : undefined,
    rowsAsArray: true,
    connectTimeout: 8000,
    ssl: secure && { ...secure, verifyIdentity: secure.rejectUnauthorized },
    disableEval: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    dateStrings: true,
    flags: '-LOCAL_FILES'
  })
  try {
    if (!plan.write) await conn.query('START TRANSACTION READ ONLY')
    return await executePlan('mysql', plan, async (plan, out) => {
      const [rows, fields] = await conn.execute({ sql: plan.text, values: plan.values, timeout: 12000 })
      if (!fields) return out.finish(rows.affectedRows)
      out.fields(
        fields.map((f) => f.name),
        fields.map((f) => driver.Types[f.columnType] || String(f.columnType))
      )
      for (const row of rows) if (!out.row(row)) break
      return out.finish()
    })
  } finally {
    conn.destroy()
  }
}

async function mssql(options, plan, secure) {
  const driver = require('mssql')
  const { host, ...rest } = options
  const pool = new driver.ConnectionPool({
    ...rest,
    server: plan.tunnel ? '127.0.0.1' : host,
    port: plan.tunnel || options.port,
    arrayRowMode: true,
    connectionTimeout: 8000,
    requestTimeout: 12000,
    pool: { min: 0, max: 1 },
    options: {
      serverName: host,
      encrypt: !!secure,
      trustServerCertificate: secure?.rejectUnauthorized === false,
      enableQuotedIdentifier: true
    }
  })
  pool.on('error', () => {})
  try {
    await pool.connect()
    const tx = plan.write && !plan.batch ? null : pool.transaction()
    if (tx) await tx.begin()
    try {
      return await executePlan(
        'mssql',
        plan,
        async (plan, out) => {
          const request = (tx || pool).request()
          plan.values.forEach((v, n) => request.input('p' + (n + 1), v))
          const data = await request.query(plan.text)
          if (!data.recordset) return out.finish(data.rowsAffected?.[0] || 0)
          out.fields(
            data.recordset.columns.map((c) => c.name),
            data.recordset.columns.map((c) => c.type?.declaration)
          )
          for (const row of data.recordset) if (!out.row(row)) break
          return out.finish(plan.write ? data.rowsAffected?.[0] || 0 : 0)
        },
        tx
      )
    } finally {
      if (tx && !plan.batch) await tx.rollback()
    }
  } finally {
    await pool.close().catch(() => {})
  }
}

async function run({ profile, plan, password }) {
  if (profile.engine === 'sqlite') return sqlite(profile, plan)
  const { host, port, user, database } = profile
  return { postgres, mysql, mssql }[profile.engine](
    { host, port, user, database, password },
    plan,
    tls(profile)
  )
}

process.on('message', async (input) => {
  let message
  try {
    message = { data: await run(input) }
  } catch (error) {
    let reason = String(error.message || 'Database request failed.')
    if (input.password) reason = reason.replaceAll(input.password, '[redacted]')
    if (input.profile.engine !== 'sqlite')
      reason = 'Database request failed. Check credentials, TLS settings and SQL syntax.'
    if (input.plan.agent)
      reason = 'Request failed. Check the table, column names and connection permissions.'
    if (error.change) reason = 'Change ' + error.change + ': ' + reason
    const detail = require('./diagnostic.cjs').diagnostic(error, input.plan, reason.slice(0, 500))
    message = { error: detail.message, detail }
  }
  process.send(message, () => {
    if (!input.plan.keep || message.error) process.exit(0)
  })
})
