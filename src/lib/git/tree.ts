import type { Entry } from './state.svelte'

export type TreeRow =
  | {
      type: 'folder'
      key: string
      path: string
      label: string
      depth: number
      closed: boolean
      paths: string[]
    }
  | { type: 'file'; key: string; item: Entry; depth: number }

type Node = { folders: Map<string, Node>; files: Entry[] }

/** Flattens changed files into rows. Folders with a single child folder share one row. */
export function treeRows(items: Entry[], isClosed: (path: string) => boolean): TreeRow[] {
  const root: Node = { folders: new Map(), files: [] }
  for (const item of items) {
    let node = root
    for (const part of item.path.split('/').slice(0, -1)) {
      if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), files: [] })
      node = node.folders.get(part)!
    }
    node.files.push(item)
  }
  const inside = (node: Node): string[] => [
    ...[...node.folders.values()].flatMap(inside),
    ...node.files.map((f) => f.path)
  ]
  const rows: TreeRow[] = []
  function walk(node: Node, prefix: string, depth: number) {
    for (const [name, child] of [...node.folders].sort(([a], [b]) => a.localeCompare(b))) {
      let label = name
      let target = child
      while (!target.files.length && target.folders.size === 1) {
        const [[next, only]] = target.folders
        label += '/' + next
        target = only
      }
      const path = prefix + label
      const closed = isClosed(path)
      rows.push({ type: 'folder', key: 'd:' + path, path, label, depth, closed, paths: inside(target) })
      if (!closed) walk(target, path + '/', depth + 1)
    }
    for (const item of node.files) rows.push({ type: 'file', key: item.key, item, depth })
  }
  walk(root, '', 0)
  return rows
}
