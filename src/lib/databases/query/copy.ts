import { formatRows } from 'common/libs/exportRows'
import { literalsOf } from 'common/libs/sqlLiterals'
import { clientOf } from '../sessions.svelte'
import { quote, show, type Format } from '../sql'
import type { GridColumn, Engine, Row } from '../types'

export function copyRows(
  format: Format,
  columns: GridColumn[],
  rows: Row[],
  engine: Engine,
  table = 'table_name'
) {
  const client = clientOf(engine)
  if (format === 'insert') {
    const literals = literalsOf(client)
    const head =
      'INSERT INTO ' +
      table +
      ' (' +
      columns.map((c) => quote(c.name, engine)).join(', ') +
      ') VALUES ('
    return rows
      .map(
        (row) =>
          head +
          row
            .map((v, i) => {
              if (v instanceof Uint8Array) {
                const hex = show(v).slice(2)
                return literals.blob(
                  { length: v.length, toString: () => hex } as unknown as Buffer,
                  true
                )
              }
              const field = columns[i]
              return field.kind === 'binary' ? literals.of(v) : literals.ofColumn(v, field)
            })
            .join(', ') +
          ');'
      )
      .join('\n')
  }
  const content = rows.map((row) =>
    Object.fromEntries(
      columns.map((c, i) => {
        const value = row[i]
        return [c.name, value instanceof Uint8Array || typeof value === 'bigint' ? show(value) : value]
      })
    )
  )
  const fields = Object.fromEntries(columns.map((c) => [c.name, c]))
  return formatRows({
    content,
    fields,
    client,
    table,
    type: format === 'markdown' ? 'md' : format === 'tsv' ? 'csv' : format,
    csvOptions: {
      header: format !== 'tsv',
      fieldDelimiter: format === 'tsv' ? '\t' : ',',
      linesTerminator: '\\n',
      stringDelimiter: 'double'
    }
  })
}
