function quote(name, engine) {
  if (typeof name !== 'string' || !name || name.includes('\0')) throw Error('Invalid identifier.')
  const d = engine === 'mysql' ? String.fromCharCode(96) : '"'
  return d + name.replaceAll(d, d + d) + d
}

function classify(source, engine, params = {}) {
  if (typeof source !== 'string' || !source.trim() || source.length > 64000 || source.includes('\0'))
    throw Error('Enter up to 64,000 SQL characters.')
  const invalid = () => {
    throw Error('Run a single SQL statement.')
  }
  const words = [],
    top = [],
    values = []
  const offsets = []
  const changes = new Set()
  let unfiltered = false
  let i = 0,
    depth = 0,
    end = false,
    text = ''
  while (i < source.length) {
    const start = i,
      c = source[i],
      next = source[i + 1]
    if (/\s/.test(c)) {
      i++
    } else if (
      (c === '-' && next === '-' && (engine !== 'mysql' || /\s/.test(source[i + 2]))) ||
      (engine === 'mysql' && c === '#')
    ) {
      while (i < source.length && !/[\r\n]/.test(source[i])) i++
    } else if (c === '/' && next === '*') {
      if (/^\/\*(?:M?!)/i.test(source.slice(i, i + 4))) invalid()
      const close = source.indexOf('*/', i + 2)
      if (close < 0 || source.slice(i + 2, close).includes('/*')) invalid()
      i = close + 2
    } else if (end) invalid()
    else if (!words.length && !/[a-z_]/i.test(c)) invalid()
    else if (c === ';') {
      end = true
      i++
    } else if (
      c === "'" ||
      c === '"' ||
      (c.charCodeAt(0) === 96 && ['mysql', 'sqlite'].includes(engine)) ||
      (c === '[' && ['sqlite', 'mssql'].includes(engine))
    ) {
      const delimiter = c === '[' ? ']' : c
      i++
      for (;;) {
        if (i >= source.length) invalid()
        if (source[i++] !== delimiter) continue
        if (['mysql', 'postgres'].includes(engine) && source[i - 2] === '\\') invalid()
        if (source[i] !== delimiter) break
        i++
      }
    } else if (engine === 'postgres' && c === '$' && /^\$(?:[a-z_]\w*)?\$/i.test(source.slice(i))) {
      const delimiter = source.slice(i).match(/^\$(?:[a-z_]\w*)?\$/i)[0]
      const close = source.indexOf(delimiter, i + delimiter.length)
      if (close < 0) invalid()
      i = close + delimiter.length
    } else if (c === ':' && source[i - 1] !== ':' && /[a-z_]/i.test(next || '')) {
      i += 2
      while (i < source.length && /\w/.test(source[i])) i++
      const name = source.slice(start + 1, i)
      if (!Object.hasOwn(params, name)) throw Error('Missing parameter: ' + name)
      const value = params[name]
      if (value !== null && !['string', 'number', 'boolean'].includes(typeof value))
        throw Error('Invalid query parameter.')
      values.push(engine === 'sqlite' && typeof value === 'boolean' ? Number(value) : value)
      const before = text.length
      text +=
        engine === 'postgres' ? '$' + values.length : engine === 'mssql' ? '@p' + values.length : '?'
      offsets.push([before, text.length, start, i])
      continue
    } else if (/[a-z_]/i.test(c)) {
      i++
      while (i < source.length && /[\w$]/.test(source[i])) i++
      let word = source.slice(start, i).toUpperCase()
      if (word === 'REPLACE' && words.length && /^\s*\(/.test(source.slice(i)))
        word = 'REPLACE_FUNCTION'
      if (['UPDATE', 'DELETE', 'MERGE', 'REPLACE'].includes(word)) changes.add(depth)
      if (word === 'WHERE') changes.delete(depth)
      words.push(word)
      if (!depth) top.push(word)
    } else {
      if (c === '(') depth++
      if (c === ')') {
        if (changes.delete(depth)) unfiltered = true
        if (--depth < 0) invalid()
      }
      i++
    }
    text += source.slice(start, i)
  }
  if (depth || !words.length) invalid()
  const first = top[0]
  if (engine === 'mssql') {
    // T-SQL can start another statement without a semicolon.
    const selects = top.flatMap((w, i) => (w === 'SELECT' ? [i] : []))
    for (const n of selects.slice(1))
      if (!['UNION', 'INTERSECT', 'EXCEPT'].includes(top[n - 1] === 'ALL' ? top[n - 2] : top[n - 1]))
        invalid()
    const verbs = [
      'INSERT',
      'DELETE',
      'MERGE',
      'DROP',
      'TRUNCATE',
      'CREATE',
      'ALTER',
      'EXEC',
      'EXECUTE'
    ]
    if (
      top.some(
        (w, i) =>
          i > 0 &&
          verbs.includes(w) &&
          !(first === 'WITH' && i === top.findIndex((v) => [...verbs, 'SELECT', 'UPDATE'].includes(v)))
      )
    )
      invalid()
    if (
      top.filter((w) => w === 'UPDATE').length > 1 ||
      (top.includes('UPDATE') && first !== 'UPDATE' && first !== 'WITH')
    )
      invalid()
  }
  const destructive =
    unfiltered || changes.size > 0 || words.some((w) => ['DROP', 'TRUNCATE'].includes(w))
  const forbidden = new Set(
    'INSERT UPDATE DELETE MERGE REPLACE INTO OUTFILE DUMPFILE CREATE ALTER DROP TRUNCATE ATTACH DETACH EXEC EXECUTE CALL COPY LOAD_EXTENSION LOAD_FILE OPENROWSET OPENDATASOURCE OPENQUERY NEXTVAL SETVAL'.split(
      ' '
    )
  )
  if (engine === 'mssql')
    for (const w of 'BEGIN ENDTRAN COMMIT ROLLBACK SAVE SET USE WAITFOR GRANT REVOKE DENY BACKUP RESTORE DECLARE DBCC THROW RAISERROR KILL SHUTDOWN ENABLE DISABLE PRINT GO BULK WRITETEXT UPDATETEXT RECONFIGURE'.split(
      ' '
    ))
      forbidden.add(w)
  if (first === 'SHOW' && words[1] === 'CREATE' && engine === 'mysql') forbidden.delete('CREATE')
  const read =
    ['SELECT', 'WITH', 'EXPLAIN', 'SHOW', 'VALUES'].includes(first) &&
    !words.some((w) => forbidden.has(w)) &&
    (first !== 'WITH' || top.includes('SELECT') || top.includes('VALUES'))
  return { text, values, read, destructive, first, offsets }
}
function compileRead(source, engine, params) {
  const result = classify(source, engine, params)
  if (!result.read) throw Error('Read mode requires one SELECT, WITH, SHOW or EXPLAIN.')
  return result
}
function plan(profile, action, source, write = false, params = {}) {
  const agent = action === 'read' || action === 'execute'
  if (action === 'read' && !profile.agentRead)
    throw Error('Agent queries are disabled on this connection.')
  const max = agent ? 100 : action === 'schema' ? 3000 : 1000
  if (action === 'schema') return { schema: true, max, agent, write: false }
  write = (action === 'run' && write === true) || action === 'execute'
  const statement = (write ? classify : compileRead)(source, profile.engine, params)
  if (
    write &&
    ![
      'SELECT',
      'WITH',
      'SHOW',
      'EXPLAIN',
      'VALUES',
      'CREATE',
      'INSERT',
      'UPDATE',
      'DELETE',
      'REPLACE',
      'MERGE',
      'ALTER',
      'DROP',
      'TRUNCATE'
    ].includes(statement.first)
  )
    throw Error('Unsupported statement.')
  return { ...statement, max, agent, write }
}
function mutation(engine, action, table, input) {
  const q = (name) => quote(name, engine)
  const path = (table.schema ? q(table.schema) + '.' : '') + q(table.name)
  const columns = table.columns.map((c) => c.name)
  const primary = table.columns.filter((c) => c.primary).map((c) => c.name)
  const params = {}
  function bind(value) {
    const name = 'v' + Object.keys(params).length
    params[name] = value
    return ':' + name
  }
  const fields = Object.keys(input.values || {})
  if (action !== 'deleteRow' && (!fields.length || fields.some((f) => !columns.includes(f))))
    throw Error('Choose valid columns.')
  if (action === 'insert')
    return {
      params,
      sql:
        'INSERT INTO ' +
        path +
        ' (' +
        fields.map(q) +
        ') VALUES (' +
        fields.map((f) => bind(input.values[f])) +
        ')'
    }
  if (
    !primary.length ||
    primary.some((f) => !Object.hasOwn(input.key || {}, f) || input.key[f] == null)
  )
    throw Error('Provide the complete primary key.')
  const where = primary.map((f) => q(f) + '=' + bind(input.key[f])).join(' AND ')
  // node:sqlite cuts text at a NUL, so another row could be shown with this same key.
  const hidden = primary.filter((f) => typeof input.key[f] === 'string')
  const guard =
    engine === 'sqlite' && hidden.length
      ? ' AND NOT EXISTS (SELECT 1 FROM ' +
        path +
        ' AS other WHERE ' +
        primary
          .map((f) => {
            const own = 'other.' + q(f),
              value = bind(input.key[f])
            return hidden.includes(f)
              ? own + '>=' + value + ' AND ' + own + '<' + value + '||char(1)'
              : own + '=' + value
          })
          .join(' AND ') +
        ' AND (' +
        hidden
          .map((f) => 'instr(CAST(other.' + q(f) + ' AS BLOB),CAST(char(0) AS BLOB))>0')
          .join(' OR ') +
        '))'
      : ''
  const sql =
    action === 'deleteRow'
      ? 'DELETE FROM ' + path
      : 'UPDATE ' + path + ' SET ' + fields.map((f) => q(f) + '=' + bind(input.values[f])).join(',')
  return { params, sql: sql + ' WHERE ' + where + guard }
}
module.exports = { quote, compileRead, classify, plan, mutation }
