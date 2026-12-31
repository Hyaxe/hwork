import type { ClientCode, QueryResult, ScriptErrorContext, TableField } from 'common/interfaces/antares'
import { literalsOf, PLAIN_NUMBER } from 'common/libs/sqlLiterals'
import { scanSql, splitStatements } from 'common/libs/sqlScanner'
import { kindOf, needsValue, operators, parseParam, quote, type Statement } from '../sql'
import type { Engine, Filter, GridColumn, Row, Scalar, Table } from '../types'

export type Data = QueryResult<Record<string, Scalar>>
export type Answer = {
  results: Data[]
  script: ScriptErrorContext | null
  error: string | null
  openTransaction: boolean
}

export function script(sql: string, client: ClientCode, offset = 0): Statement[] {
  const { statements, ends } = splitStatements(sql, client, { final: true })
  return statements.flatMap((part, i) => {
    const from = sql.indexOf(part.trim(), ends[i - 1] ?? 0)
    return scanSql(part, client).some(
      (segment) => segment.type === 'code' && /[^\s;]/.test(part.slice(segment.start, segment.end))
    )
      ? [{ sql: part.trim(), from: offset + Math.max(0, from), to: offset + ends[i] }]
      : []
  })
}

export function bindSql(sql: string, client: ClientCode, params?: Record<string, string>) {
  const names = new Set<string>()
  const query = scanSql(sql, client)
    .map(({ type, start, end }) => {
      const part = sql.slice(start, end)
      if (type !== 'code') return part
      return part.replace(/(?<![:\w]):([A-Za-z_]\w*)/g, (token, name) => {
        names.add(name)
        if (!params || !Object.hasOwn(params, name)) return token
        const value = params[name]
        return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value.trim())
          ? value.trim()
          : literalsOf(client).of(parseParam(value))
      })
    })
    .join('')
  return { query, names: [...names] }
}

export function conditions(
  filters: Filter[],
  fields: TableField[],
  engine: Engine,
  client: ClientCode
) {
  const literals = literalsOf(client)
  return filters.flatMap(({ column, operator, value }) => {
    if (!column || (needsValue(operator) && value === '')) return []
    const name = quote(column, engine)
    if (!needsValue(operator)) return [name + (operator === 'null' ? ' IS NULL' : ' IS NOT NULL')]
    if (operator === 'contains' || operator === 'starts')
      return [name + ' LIKE ' + literals.string((operator === 'contains' ? '%' : '') + value + '%')]
    const kind = kindOf(fields.find((f) => f.name === column)?.type ?? '')
    const arg =
      kind === 'number' && PLAIN_NUMBER.test(value)
        ? value
        : kind === 'boolean' && /^(true|false)$/i.test(value)
          ? literals.boolean(value.toLowerCase() === 'true')
          : literals.string(value)
    return [name + ' ' + operators.find((o) => o.value === operator)!.sign + ' ' + arg]
  })
}

export function unpack(data: Data) {
  const raw = data.rows || []
  const keys = Object.keys(raw[0] ?? {})
  const fields = data.fields?.length
    ? data.fields
    : keys.map((name) => ({ name, type: '' }) as TableField)
  const labels = fields.map((f) => f.alias || f.name)
  const lookup = fields.map((f, i) => {
    const name = labels[i]
    return (
      [f.tableAlias + '.' + name, f.table + '.' + name, name, f.name].find((k) => keys.includes(k)) ??
      keys[i]
    )
  })
  const names = labels.map((n, i) =>
    labels.indexOf(n) === labels.lastIndexOf(n) ? n : (lookup[i] ?? n)
  )
  const rows: Row[] = raw.map((row) => lookup.map((k) => row[k]))
  const columns: GridColumn[] = fields.map((f, i) => {
    const fk = data.keys?.find(
      (k) =>
        k.field === (f.orgName || f.name) &&
        (!f.orgTable || f.orgTable === k.table) &&
        (!f.schema || k.schema === f.schema)
    )
    return {
      name: names[i],
      type: f.type || '',
      kind: rows.slice(0, 50).some((row) => row[i] instanceof Uint8Array)
        ? 'binary'
        : kindOf(
            f.type,
            rows.slice(0, 50).map((r) => r[i])
          ),
      primary: f.key === 'pri',
      indexed: f.key === 'uni' ? 'unique' : (f.key as string) === 'mul' ? 'plain' : undefined,
      enumValues: f.enumValues,
      generated: !!f.generated || f.isSystemValue,
      foreign: fk?.refTable
        ? { column: names[i], table: fk.refTable, to: fk.refField, schema: fk.refSchema || f.schema }
        : undefined
    }
  })
  return { fields, names, columns, rows }
}

export function metadata(schema: string, name: string, columns: GridColumn[], view: boolean): Table {
  return {
    schema,
    name,
    kind: view ? 'view' : 'table',
    columns: columns.map((c) => ({ ...c, primary: !!c.primary })),
    indexes: [],
    foreignKeys: columns.flatMap((c) => (c.foreign ? [c.foreign] : [])),
    rows: null
  }
}
