import { preferences } from '$lib/settings/preferences.svelte'
import { show } from './sql'
import type { GridColumn, Row, Scalar } from './types'
export type Mark = {
  state: 'new' | 'deleted' | 'changed'
  /** Unsaved values by column index. `undefined` in a new row means the database default. */
  values?: Record<number, Scalar>
  error?: string
}
export type Place = { row: Row; column: number; value: Scalar | undefined; rows: Row[] }

/** Width of one character in a cell: cells use `text-xs`, and code fonts are at most 0.6em wide. */
export const glyph = () => (preferences.values.uiSize - 1) * 0.6

/** Column widths a person chose, kept while the app is open. */
export const chosen = new Map<string, Record<string, number>>()

export function measure(columns: GridColumn[], rows: Row[]) {
  const sample = rows.slice(0, 80)
  return columns.map((column, index) => {
    let length = 4
    for (const row of sample)
      length = Math.max(
        length,
        Math.min(44, row[index] instanceof Uint8Array ? 24 : show(row[index] ?? null).length)
      )
    const head =
      column.name.length * glyph() + (column.primary || column.foreign || column.indexed ? 18 : 0) + 40
    return Math.round(Math.min(340, Math.max(64, head, length * glyph() + 26)))
  })
}

const word = /^(?:[a-z][a-z\d]*(?:[ _-][a-z\d]+){0,2}|[A-Z][A-Z\d]*(?:_[A-Z\d]+)*)$/

/** Text that names one of a few states, such as an enum or a status column. */
function choice(column: GridColumn, index: number, rows: Row[]) {
  if (column.enumValues || /^(enum|set)\b/i.test(column.type)) return true
  const seen = rows
    .slice(0, 80)
    .map((row) => row[index])
    .filter((value) => value !== null)
  return (
    seen.length >= 8 &&
    new Set(seen).size <= 6 &&
    seen.every((value) => typeof value === 'string' && value.length <= 24 && word.test(value))
  )
}

/** The colour of a column's values. */
export function tone(column: GridColumn, index: number, rows: Row[]) {
  if (column.kind === 'number' || column.kind === 'boolean') return 'text-value-number'
  if (column.kind === 'date') return 'text-value-date'
  if (column.kind === 'json' || column.kind === 'binary') return 'text-value-data'
  return choice(column, index, rows) ? 'text-value-choice' : 'text-value-text'
}

export const display = (value: Scalar | undefined, kind: string) => {
  if (value === undefined) return 'default'
  if (value === null) return 'NULL'
  if (value instanceof Uint8Array)
    return (
      show(value.subarray(0, 64)) + (value.length > 64 ? '...' : '') + ' (' + value.length + ' bytes)'
    )
  const text = show(value)
  return text.length > 300 ? text.slice(0, 300) + '…' : text.replace(/\s*\r?\n\s*/g, ' ↵ ')
}
