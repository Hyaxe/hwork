import type {
  SchemaInfos,
  FunctionInfos,
  TableInfos,
  TriggerInfos,
  EventInfos
} from 'common/interfaces/antares'
import type { Customizations } from 'common/interfaces/customizations'
import type { ObjectType } from '../state.svelte'
import type { Engine } from '../types'

export const sslDefault = (host: string) => !/^(localhost|127\.0\.0\.1|::1)$/i.test(host.trim())

export function parseConnection(text: string) {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    throw Error('Invalid connection URL.')
  }
  const scheme = url.protocol.slice(0, -1)
  const engine = (
    scheme === 'postgresql' ? 'postgres' : scheme === 'sqlserver' ? 'mssql' : scheme
  ) as Engine
  if (!['postgres', 'mysql', 'mariadb', 'mssql', 'firebird'].includes(engine) || !url.hostname)
    throw Error('Invalid connection URL.')
  return {
    engine,
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port),
    user: decodeURIComponent(url.username),
    database: decodeURIComponent(url.pathname.slice(1).split(';')[0])
  }
}

export type Schema = SchemaInfos & { triggerFunctions?: FunctionInfos[]; attached?: { name: string } }
export type Item = { name: string; orgName?: string } & Partial<
  Pick<TableInfos, 'size' | 'rows'> &
    Pick<TriggerInfos, 'table' | 'enabled'> &
    Pick<EventInfos, 'enabled'>
>
export const types: ObjectType[] = [
  'table',
  'view',
  'materializedView',
  'trigger',
  'triggerFunction',
  'function',
  'routine',
  'scheduler',
  'sequence',
  'userType'
]
export const favoriteKey = (schema: string, name: string) => JSON.stringify([schema, name])
export function groups(
  schema: Schema,
  can: Customizations,
  favorites: ReadonlySet<string>,
  words: string[] = []
) {
  const result: { type: ObjectType; items: Item[] }[] = []
  for (const type of types) {
    if (!can[(type + 's') as keyof Customizations]) continue
    const list: Item[] =
      type === 'table' || type === 'view' || type === 'materializedView'
        ? (schema.tables ?? []).filter((t) => t.type === type)
        : (schema[
            type === 'routine'
              ? 'procedures'
              : ((type + 's') as
                  | 'functions'
                  | 'schedulers'
                  | 'triggers'
                  | 'sequences'
                  | 'userTypes'
                  | 'triggerFunctions')
          ] ?? [])
    const items = words.length
      ? list.filter((row) => words.every((word) => row.name.toLowerCase().includes(word)))
      : list
    if (!items.length) continue
    if (type === 'table' && favorites.size) {
      const first: Item[] = [],
        rest: Item[] = []
      for (const item of items)
        (favorites.has(favoriteKey(schema.name, item.name)) ? first : rest).push(item)
      result.push({ type, items: first.concat(rest) })
    } else result.push({ type, items })
  }
  return result
}
export function drop(type: ObjectType, schema: string, name: string) {
  const kind = type === 'triggerFunction' ? 'function' : type
  const key = kind === 'function' ? 'func' : kind === 'materializedView' ? 'view' : kind
  return {
    channel: 'drop-' + kind.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()),
    args: { schema, [key]: name }
  }
}
export function size(bytes: number) {
  const unit = Math.min(4, Math.max(0, Math.floor(Math.log2(bytes) / 10)))
  return Number((bytes / 1024 ** unit).toFixed(1)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit]
}

/** System catalogs remain browsable, separately from the user's schemas. */
export function splitSchemas(rows: Schema[], can: Customizations) {
  const system: Schema[] = [],
    regular: Schema[] = []
  const catalogs: Record<string, RegExp> = {
    postgresql: /^(pg_catalog|information_schema|pg_toast.*|pg_temp.*)$/,
    mysql: /^(information_schema|performance_schema|mysql|sys)$/i,
    sqlserver: /^(information_schema|sys)$/i
  }
  const pattern = can.sqlDialect === 'mariadb' ? catalogs.mysql : catalogs[can.sqlDialect ?? '']
  for (const row of rows) (!row.attached && pattern?.test(row.name) ? system : regular).push(row)
  return { regular, system }
}
