import type { Snippet } from '../chat/snippet'
import type { Engine, Filter, GridColumn, Kind, Operator, Profile, Row, Scalar, Table } from './types'

/* ---------- Tokens ---------- */

export type Token = {
  kind: 'word' | 'quoted' | 'string' | 'number' | 'comment' | 'param' | 'symbol'
  text: string
  from: number
}

const pattern =
  /(--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|('(?:[^']|'')*(?:'|$)|\$([A-Za-z_]*)\$[\s\S]*?(?:\$\3\$|$))|("(?:[^"]|"")*(?:"|$)|`(?:[^`]|``)*(?:`|$)|\[[A-Za-z_][^\]\n]*\])|(::)|(:[A-Za-z_]\w*)|(\d+(?:\.\d+)?(?:e[+-]?\d+)?)|([\p{L}_@#][\p{L}\d_$#]*)|(<>|!=|>=|<=|\|\||->>|->|\S)/giu

export function tokenize(sql: string): Token[] {
  const tokens: Token[] = []
  for (const match of sql.matchAll(pattern)) {
    const kind = match[1]
      ? 'comment'
      : match[2]
        ? 'string'
        : match[4]
          ? 'quoted'
          : match[6]
            ? 'param'
            : match[7]
              ? 'number'
              : match[8]
                ? 'word'
                : 'symbol'
    tokens.push({ kind, text: match[0], from: match.index })
  }
  return tokens
}

export type Statement = { sql: string; from: number; to: number }

/** Splits a script on semicolons outside strings, comments and trigger bodies. */
export function statements(sql: string): Statement[] {
  const list: Statement[] = []
  let start = -1
  let end = 0
  let depth = 0
  let trigger = false
  let words = 0
  const flush = (to: number) => {
    if (start >= 0 && words) list.push({ sql: sql.slice(start, to).trim(), from: start, to })
    start = -1
    depth = 0
    trigger = false
    words = 0
  }
  for (const token of tokenize(sql)) {
    if (token.text === ';' && !depth) {
      flush(token.from + 1)
      continue
    }
    if (start < 0) start = token.from
    end = token.from + token.text.length
    if (token.kind === 'comment') continue
    words++
    if (token.kind !== 'word') continue
    const word = token.text.toUpperCase()
    if (words < 6 && ['TRIGGER', 'PROCEDURE', 'FUNCTION'].includes(word)) trigger = true
    if (!trigger) continue
    if (word === 'BEGIN' || word === 'CASE') depth++
    if (word === 'END' && depth) depth--
  }
  flush(end)
  return list
}

export function statementAt(sql: string, at: number): Statement | undefined {
  const list = statements(sql)
  return list.find((s) => at >= s.from && at <= s.to) ?? list.findLast((s) => s.to <= at) ?? list[0]
}

/** Names of `:name` placeholders in the order they appear. */
export function placeholders(sql: string) {
  return [...new Set(tokenize(sql).flatMap((t) => (t.kind === 'param' ? [t.text.slice(1)] : [])))]
}

const reading = new Set([
  'SELECT',
  'WITH',
  'VALUES',
  'EXPLAIN',
  'SHOW',
  'DESCRIBE',
  'DESC',
  'PRAGMA',
  'TABLE'
])
const changing = /^(INSERT|UPDATE|DELETE|MERGE|REPLACE)$/i

/** The keyword that makes a statement a change, or null for a read. */
export function changes(sql: string): string | null {
  const words = tokenize(sql).filter((t) => t.kind === 'word' || t.kind === 'symbol')
  const first = words.find((t) => t.kind === 'word')?.text.toUpperCase()
  if (!first) return null
  if (!reading.has(first)) return first
  if (first !== 'WITH') return null
  return (
    words.find((t, i) => changing.test(t.text) && words[i - 1]?.text !== '.')?.text.toUpperCase() ??
    null
  )
}

/* ---------- Names and literals ---------- */

const plain = /^[a-z_][a-z0-9_]*$/
const reserved = new Set(
  'all and as asc between by case check column constraint create cross current_date default delete desc distinct drop else end exists foreign from full group having in index inner insert into is join key left like limit not null offset on or order outer primary references right select set table then to union unique update user using values view when where with'.split(
    ' '
  )
)

export function quote(name: string, engine: Engine) {
  const [open, close] = isMysql(engine) ? ['`', '`'] : engine === 'mssql' ? ['[', ']'] : ['"', '"']
  return open + name.replaceAll(close, close + close) + close
}
/** Quotes only when the database needs it, so generated SQL stays readable. */
export const ident = (name: string, engine: Engine) =>
  plain.test(name) && !reserved.has(name) ? name : quote(name, engine)

const homes: Record<Engine, string> = {
  postgres: 'public',
  mssql: 'dbo',
  mysql: '',
  mariadb: '',
  sqlite: '',
  duckdb: 'main',
  firebird: ''
}
const isMysql = (engine: Engine) => engine === 'mysql' || engine === 'mariadb'
export function tableName(table: { name: string; schema?: string }, engine: Engine) {
  const schema =
    table.schema && table.schema !== 'main' && table.schema !== homes[engine] ? table.schema : ''
  return (schema && !isMysql(engine) ? ident(schema, engine) + '.' : '') + ident(table.name, engine)
}

/** Always names the schema, because the search path can put another table first. */
function source(table: { name: string; schema?: string }, engine: Engine) {
  return (
    (table.schema && !isMysql(engine) && engine !== 'sqlite' ? ident(table.schema, engine) + '.' : '') +
    ident(table.name, engine)
  )
}

export function literal(value: Scalar, engine: Engine) {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return engine === 'postgres' ? String(value) : value ? '1' : '0'
  const text = "'" + show(value).replaceAll("'", "''") + "'"
  return isMysql(engine) ? text.replaceAll('\\', '\\\\') : text
}

/* ---------- Values ---------- */

export function kindOf(type: string, samples: Scalar[] = []): Kind {
  const name = (type ?? '').toLowerCase()
  if (/json/.test(name)) return 'json'
  if (/bool|^bit(\(1\))?$/.test(name)) return 'boolean'
  if (/date|time|year/.test(name)) return 'date'
  if (/blob|bytea|binary|image|rowversion/.test(name)) return 'binary'
  if (/int(?!erval)|serial|num|dec|real|float|double|money/.test(name)) return 'number'
  const seen = samples.filter((v) => v !== null)
  if (
    seen.length &&
    seen.every((v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d([T ]\d\d:\d\d|$)/.test(v))
  )
    return 'date'
  if (seen.length && seen.every((v) => typeof v === 'number')) return 'number'
  if (seen.length && seen.every((v) => typeof v === 'boolean')) return 'boolean'
  if (
    seen.length &&
    seen.every((v) => typeof v === 'string' && /^\s*[[{]/.test(v) && json(v) !== undefined)
  )
    return 'json'
  return 'text'
}

export function json(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/** The runtime shortens long text and replaces blobs, so those cells must never be written back. */
export const partial = (value: Scalar) =>
  typeof value === 'string' &&
  ((value.length > 1024 && value.endsWith('…')) || /^\[\d+ bytes\]$/.test(value))

export function parseValue(text: string, kind: Kind): Scalar {
  if (kind === 'number') {
    const trimmed = text.trim()
    if (!trimmed) return null
    const number = Number(trimmed)
    return Number.isSafeInteger(number) && /^-?(?:0|[1-9]\d*)$/.test(trimmed) ? number : trimmed
  }
  if (kind === 'boolean') {
    if (/^(true|t|yes)$/i.test(text.trim())) return true
    if (/^(false|f|no)$/i.test(text.trim())) return false
    return text.trim() === '' ? null : /^\d+$/.test(text.trim()) ? Number(text) : text
  }
  if (kind === 'date' && !text.trim()) return null
  return text
}

/** What someone typed for a `:name` placeholder. Quote a number to send it as text. */
export function parseParam(text: string): Scalar {
  const value = text.trim()
  if (/^null$/i.test(value)) return null
  if (/^(true|false)$/i.test(value)) return value.toLowerCase() === 'true'
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(value) && Number.isSafeInteger(Math.trunc(Number(value))))
    return Number(value)
  return /^'.*'$/s.test(value) ? value.slice(1, -1).replaceAll("''", "'") : text
}

export const show = (value: Scalar): string =>
  value === null
    ? 'NULL'
    : value instanceof Date
      ? Number.isNaN(value.getTime())
        ? 'Invalid date'
        : value.toISOString()
      : value instanceof Uint8Array
        ? '0x' + Array.from(value, (b) => b.toString(16).padStart(2, '0')).join('')
        : typeof value === 'object'
          ? JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v))
          : String(value)

/* ---------- Table browsing ---------- */

export const operators: { value: Operator; label: string; sign?: string }[] = [
  { value: 'equals', label: 'is', sign: '=' },
  { value: 'not', label: 'is not', sign: '<>' },
  { value: 'contains', label: 'contains' },
  { value: 'starts', label: 'starts with' },
  { value: 'greater', label: 'greater than', sign: '>' },
  { value: 'atleast', label: 'at least', sign: '>=' },
  { value: 'less', label: 'less than', sign: '<' },
  { value: 'atmost', label: 'at most', sign: '<=' },
  { value: 'null', label: 'is empty (NULL)' },
  { value: 'notnull', label: 'has a value' }
]
export const needsValue = (operator: Operator) => operator !== 'null' && operator !== 'notnull'

type Browse = {
  table: Table
  engine: Engine
  filters: Filter[]
  sort: { column: string; desc: boolean } | null
  limit?: number
  offset?: number
}

function where({ table, engine, filters }: Browse, value: (v: Scalar) => string) {
  const parts = filters.flatMap((filter) => {
    const column = table.columns.find((c) => c.name === filter.column)
    if (!column) return []
    const name = ident(column.name, engine)
    if (filter.operator === 'null') return [name + ' IS NULL']
    if (filter.operator === 'notnull') return [name + ' IS NOT NULL']
    const kind = kindOf(column.type)
    if (filter.operator === 'contains' || filter.operator === 'starts') {
      const cast =
        engine === 'mssql'
          ? 'nvarchar(max)'
          : isMysql(engine)
            ? 'char'
            : engine === 'firebird'
              ? 'varchar(8191)'
              : 'text'
      const target = kind === 'text' ? name : 'CAST(' + name + ' AS ' + cast + ')'
      const escaped = filter.value.replace(/[!%_[]/g, '!$&')
      const text = (filter.operator === 'contains' ? '%' : '') + escaped + '%'
      return [
        target +
          (engine === 'postgres' || engine === 'duckdb' ? ' ILIKE ' : ' LIKE ') +
          value(text) +
          " ESCAPE '!'"
      ]
    }
    const sign = operators.find((o) => o.value === filter.operator)!.sign!
    return [name + ' ' + sign + ' ' + value(parseValue(filter.value, kind))]
  })
  return parts.length ? '\nWHERE ' + parts.join('\n  AND ') : ''
}

function binder() {
  const params: Record<string, Scalar> = {}
  let count = 0
  return {
    params,
    bind(value: Scalar) {
      const name = 'f' + ++count
      params[name] = value
      return ':' + name
    }
  }
}

function select(options: Browse, value: (v: Scalar) => string) {
  const { table, engine, sort, limit = 500, offset = 0 } = options
  const keys = table.columns
    .filter((c) => c.primary && c.name !== sort?.column)
    .map((c) => ident(c.name, engine))
  const order = [...(sort ? [ident(sort.column, engine) + (sort.desc ? ' DESC' : '')] : []), ...keys]
  if (!order.length && engine === 'mssql') order.push('(SELECT NULL)')
  const page =
    engine === 'mssql'
      ? '\nOFFSET ' + offset + ' ROWS FETCH NEXT ' + limit + ' ROWS ONLY'
      : '\nLIMIT ' + limit + (offset ? ' OFFSET ' + offset : '')
  return (
    'SELECT *\nFROM ' +
    source(table, engine) +
    where(options, value) +
    (order.length ? '\nORDER BY ' + order.join(', ') : '') +
    page
  )
}

export function browse(options: Browse) {
  const { params, bind } = binder()
  return { sql: select(options, bind), params }
}
export function count(options: Browse) {
  const { params, bind } = binder()
  return {
    sql:
      'SELECT COUNT(*) AS total FROM ' + source(options.table, options.engine) + where(options, bind),
    params
  }
}
/** The same query with its values written out, for the editor. */
export const readable = (options: Browse) => select(options, (v) => literal(v, options.engine)) + ';'

/* ---------- Copy formats ---------- */

export type Format = 'tsv' | 'csv' | 'json' | 'markdown' | 'insert'
export const formats: { id: Format; label: string }[] = [
  { id: 'csv', label: 'CSV' },
  { id: 'json', label: 'JSON' },
  { id: 'markdown', label: 'Markdown table' },
  { id: 'insert', label: 'INSERT statements' }
]

const clip = (text: string, limit: number) =>
  text.length > limit ? text.slice(0, limit - 1) + '…' : text

export function markdown(columns: string[], rows: Row[], limit = Infinity) {
  const cell = (value: Scalar) => clip(show(value), limit).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
  const line = (values: Scalar[]) => '| ' + values.map(cell).join(' | ') + ' |'
  return [line(columns), '| ' + columns.map(() => '---').join(' | ') + ' |', ...rows.map(line)].join(
    '\n'
  )
}

export function serialize(
  format: Format,
  columns: string[],
  rows: Row[],
  engine: Engine,
  table = 'table_name'
) {
  if (format === 'markdown') return markdown(columns, rows)
  if (format === 'json')
    return JSON.stringify(
      rows.map((row) => Object.fromEntries(columns.map((c, i) => [c, row[i]]))),
      (_, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? show(v) : v),
      2
    )
  if (format === 'insert') {
    const head =
      'INSERT INTO ' + table + ' (' + columns.map((c) => ident(c, engine)).join(', ') + ') VALUES '
    return rows
      .map((row) => head + '(' + row.map((v) => literal(v, engine)).join(', ') + ');')
      .join('\n')
  }
  if (format === 'tsv')
    return rows
      .map((row) => row.map((v) => (v === null ? '' : show(v).replace(/[\t\r\n]+/g, ' '))).join('\t'))
      .join('\n')
  const cell = (value: Scalar) => {
    const text = value === null ? '' : show(value)
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
  }
  return [columns, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
}

/** Query and rows for the composer. Bounded, so a large result cannot flood a thread. */
export function forChat(
  profile: Pick<Profile, 'name' | 'engine' | 'environment'>,
  sql: string,
  columns: string[],
  rows: Row[],
  total: number,
  label: string
) {
  const shown = rows.slice(0, 50)
  const width = Math.min(columns.length, 20)
  const environment = profile.environment === 'none' ? '' : ', ' + profile.environment
  const where = profile.name + ' (' + label + environment + ')'
  const snippets: Snippet[] = []
  if (sql.trim())
    snippets.push({
      kind: 'query',
      title: 'Query on ' + where,
      lang: 'sql',
      text: clip(sql.trim(), 4000)
    })
  const parts: string[] = []
  if (columns.length)
    parts.push(
      markdown(
        columns.slice(0, width),
        shown.map((r) => r.slice(0, width)),
        200
      )
    )
  const notes = []
  if (shown.length < total)
    notes.push('Showing ' + shown.length + ' of ' + total.toLocaleString('en') + ' rows.')
  if (width < columns.length) notes.push('Showing ' + width + ' of ' + columns.length + ' columns.')
  if (notes.length) parts.push(notes.join(' '))
  if (parts.length)
    snippets.push({
      kind: 'data',
      title: (total === 1 ? '1 row' : total.toLocaleString('en') + ' rows') + ' from ' + where,
      lang: 'markdown',
      text: parts.join('\n\n')
    })
  return snippets
}

/* ---------- Errors ---------- */

export type Problem = {
  message: string
  from?: number
  to?: number
  line?: number
  found?: string
  suggestion?: string
}

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length]
}

/** Finds the place a database error talks about, inside the whole document. */
export function locate(
  message: string,
  statement: Statement,
  names: string[],
  detail?: { position?: number; line?: number }
): Problem {
  const problem: Problem = { message }
  const place = (from: number, length: number) => {
    problem.from = statement.from + from
    problem.to = problem.from + Math.max(1, length)
    problem.found = statement.sql.slice(from, from + length)
  }
  const { position, line } = detail ?? {}
  if (position && position <= statement.sql.length) {
    const at = position - 1
    place(at, /^[\w$]+/.exec(statement.sql.slice(at))?.[0].length ?? 1)
  } else if (line) {
    const lines = statement.sql.split('\n')
    if (line <= lines.length)
      place(lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0), lines[line - 1].length)
  }
  if (
    problem.found &&
    /no such|does not exist|doesn't exist|unknown column|invalid (object|column)|no column named/i.test(
      message
    )
  ) {
    const word = problem.found.replace(/^["'`[]|["'`\]]$/g, '').toLowerCase()
    const best = names
      .map((name) => ({ name, score: distance(word, name.toLowerCase()) }))
      .sort((a, b) => a.score - b.score)[0]
    if (best && best.score > 0 && best.score <= Math.max(2, Math.floor(word.length / 3)))
      problem.suggestion = best.name
  }
  return problem
}
