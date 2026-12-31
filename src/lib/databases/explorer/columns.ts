import type { Session, TableField } from '../sessions.svelte'
import type { Hit } from '../types'
import { favoriteKey } from './model'

type Columns = { schema: string; table: string; fields: TableField[] }
// Keep references only to metadata already requested in the tree.
const seen = new WeakMap<Session, { revision: number; entries: Map<string, Columns> }>()
export async function columnsOf(session: Session, schema: string, table: string) {
  const revision = session.revision
  const fields = await session.columns(schema, table)
  if (session.state === 'open' && session.revision === revision) {
    let index = seen.get(session)
    if (index?.revision !== revision) {
      index = { revision, entries: new Map() }
      seen.set(session, index)
    }
    index.entries.set(favoriteKey(schema, table), { schema, table, fields })
  }
  return fields
}
export function matchingColumns(session: Session, terms: string[]) {
  const index = seen.get(session)
  const hits: Hit[] = []
  if (session.state !== 'open' || session.revision !== index?.revision) return hits
  for (const { schema, table, fields } of index.entries.values()) {
    for (const { name } of fields) {
      if (terms.every((term) => name.toLowerCase().includes(term)))
        hits.push({ id: session.id, kind: 'column', title: name, column: name, table, schema })
      if (hits.length === 25) return hits
    }
  }
  return hits
}
