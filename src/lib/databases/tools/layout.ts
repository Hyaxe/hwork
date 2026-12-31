import type { SchemaDiagram, SchemaDiagramRelation } from 'common/interfaces/antares'
export const width = 248,
  line = 23,
  header = 34
export type Point = { x: number; y: number }
export type Box = Point & { height: number }
export function layout(data: SchemaDiagram) {
  const boxes: Record<string, Box> = Object.create(null)
  const cols = Math.ceil(Math.sqrt(data.tables.length * 0.8)) || 1
  const ends = Array<number>(cols).fill(24)
  const neighbors = new Map(data.tables.map((t) => [t.name, new Set<string>()]))
  for (const r of data.relations) {
    neighbors.get(r.table)?.add(r.refTable)
    neighbors.get(r.refTable)?.add(r.table)
  }
  const byName = new Map(data.tables.map((t) => [t.name, t]))
  const seen = new Set<string>()
  for (const root of [...data.tables].sort(
    (a, b) => neighbors.get(b.name)!.size - neighbors.get(a.name)!.size
  )) {
    const queue = new Set([root.name])
    for (const name of queue) {
      const table = byName.get(name)
      if (!table || seen.has(name)) continue
      seen.add(name)
      const col = ends.indexOf(Math.min(...ends))
      const height = header + line * table.fields.length + 8
      boxes[name] = { x: 24 + col * (width + 80), y: ends[col], height }
      ends[col] += height + 48
      for (const next of neighbors.get(name)!) if (!seen.has(next)) queue.add(next)
    }
  }
  return Object.fromEntries(Object.entries(boxes))
}
export function bounds(boxes: Record<string, Box>) {
  const all = Object.values(boxes)
  const x = Math.min(0, ...all.map((b) => b.x - 24)),
    y = Math.min(0, ...all.map((b) => b.y - 24))
  return {
    x,
    y,
    w: Math.max(1, ...all.map((b) => b.x + width + 60)) - x,
    h: Math.max(1, ...all.map((b) => b.y + b.height + 24)) - y
  }
}
export function link(
  r: SchemaDiagramRelation,
  boxes: Record<string, Box>,
  offsets: Map<string, Map<string, number>>
) {
  const a = boxes[r.table],
    b = boxes[r.refTable]
  if (!a || !b) return ''
  const y = a.y + (offsets.get(r.table)?.get(r.field) ?? header / 2),
    v = b.y + (offsets.get(r.refTable)?.get(r.refField) ?? header / 2)
  const same = Math.abs(a.x - b.x) < width + 10
  const x = a.x + (same || a.x < b.x ? width : 0),
    u = b.x + (same || a.x > b.x ? width : 0)
  const mid = same ? Math.max(x, u) + 32 : (x + u) / 2
  return 'M' + x + ' ' + y + ' H' + mid + ' V' + v + ' H' + u
}
