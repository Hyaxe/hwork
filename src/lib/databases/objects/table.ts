// Adapted from Antares SQL (MIT, vendor/antares/LICENSE), WorkspaceTabPropsTable.
import type {
  TableField,
  TableIndex,
  TableForeign,
  TableCheck,
  TableOptions,
  AlterTableParams
} from 'common/interfaces/antares'
import { diffTableFields, diffTableForeigns } from 'common/libs/tableDiff'
import { groupTableIndexes, renameIndexColumn, type TableIndexRow } from 'common/libs/tableIndexes'
import type { Session } from '../sessions.svelte'

export type Design = {
  schema: string
  options: TableOptions
  fields: TableField[]
  indexes: TableIndex[]
  foreigns: TableForeign[]
  checks: TableCheck[]
}
export const id = () => crypto.randomUUID()
export const options = (names: string[] = []) =>
  [...new Set(names)].map((value) => ({ label: value || 'None', value }))
export function column(schema: string, name: string, type: string): TableField {
  // The drivers distinguish null (no default) from an empty string.
  return {
    _antares_id: id(),
    schema,
    name,
    type,
    alias: '',
    orgTable: '',
    tableAlias: '',
    nullable: false,
    default: null as unknown as string,
    defaultType: 'noval',
    comment: '',
    onUpdate: '',
    autoIncrement: false
  }
}
function identify<T>(item: T) {
  return { ...item, _antares_id: id() }
}
export async function readDesign(
  session: Pick<Session, 'ask' | 'can'>,
  schema: string,
  table: string
): Promise<Design> {
  const ref = { schema, table },
    can = session.can
  if (!table)
    return {
      schema,
      options: { name: '', comment: '' },
      fields: [],
      indexes: [],
      foreigns: [],
      checks: []
    }
  const [options, fields, rows, foreigns, checks] = await Promise.all([
    session.ask<TableOptions>('get-table-options', ref),
    session.ask<TableField[]>('get-table-columns', ref),
    can.indexes ? session.ask<TableIndexRow[]>('get-table-indexes', ref) : [],
    can.foreigns ? session.ask<TableForeign[]>('get-key-usage', ref) : [],
    can.tableCheck ? session.ask<TableCheck[] | false>('get-table-checks', ref) : []
  ])
  return {
    schema,
    options: { ...options, name: table },
    fields: fields.map((f) =>
      identify({
        ...f,
        defaultType: f.autoIncrement
          ? 'autoincrement'
          : f.default == null
            ? 'noval'
            : f.default === 'NULL'
              ? 'null'
              : isNaN(+f.default) && !String(f.default).startsWith("'")
                ? 'expression'
                : 'custom'
      })
    ),
    indexes: groupTableIndexes(rows.filter((row) => row.type !== 'FOREIGN KEY')).map(identify),
    foreigns: foreigns.map((row) => identify(row)),
    checks: (checks || []).map((row) => identify(row))
  }
}
export function rename(d: Design, f: TableField, name: string) {
  renameIndexColumn(d.indexes, f.name, name)
  for (const key of d.foreigns) if (key.field === f.name) key.field = name
  f.name = name
}
export function remove(d: Design, f: TableField) {
  d.fields = d.fields.filter((row) => row !== f)
  const lost = new Set(d.foreigns.filter((k) => k.field === f.name).map((k) => k.constraintName))
  d.foreigns = d.foreigns.filter((k) => !lost.has(k.constraintName))
  for (const index of d.indexes)
    for (const key of ['fields', 'descending', 'include'] as const) {
      if (index[key]) index[key] = index[key].filter((name) => name !== f.name)
    }
  d.indexes = d.indexes.filter((index) => index.fields.length)
}
function diff<T extends TableIndex | TableCheck>(before: T[], after: T[]) {
  const old = new Map(before.map((row) => [row._antares_id, row]))
  const next = new Map(after.map((row) => [row._antares_id, row]))
  return {
    additions: after.filter((row) => !old.has(row._antares_id)),
    deletions: before.filter((row) => !next.has(row._antares_id)),
    changes: before.flatMap((row) => {
      const current = next.get(row._antares_id)
      return current && JSON.stringify(row) !== JSON.stringify(current)
        ? [
            {
              ...current,
              oldName: row.name,
              ...('fields' in row ? { oldType: row.type, oldWhere: row.where } : {})
            }
          ]
        : []
    })
  }
}
export function alter(before: Design, after: Design): AlterTableParams {
  const { foreigns, ...foreignChanges } = diffTableForeigns(before.foreigns, after.foreigns)
  const options = Object.fromEntries(
    Object.entries(after.options).filter(
      ([key, value]) => before.options[key as keyof TableOptions] !== value
    )
  )
  return {
    schema: after.schema,
    table: before.options.name!,
    options,
    ...diffTableFields(before.fields, after.fields),
    tableStructure: {
      name: after.options.name!,
      fields: after.fields,
      indexes: after.indexes,
      foreigns
    },
    indexChanges: diff(before.indexes, after.indexes),
    foreignChanges,
    checkChanges: diff(before.checks, after.checks)
  }
}
export function move<T>(rows: T[], i: number, by: number) {
  if (i + by >= 0 && i + by < rows.length) rows.splice(i + by, 0, ...rows.splice(i, 1))
}
