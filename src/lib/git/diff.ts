export type DiffRow = {
  body: string
  kind: 'meta' | 'hunk' | 'context' | 'added' | 'removed'
  old?: number
  next?: number
}

/** Classifies every line of a patch and numbers it from the hunk headers. */
export function patchLines(patch: string) {
  const rows: DiffRow[] = []
  let old = 0,
    next = 0,
    oldLeft = 0,
    nextLeft = 0,
    inHunk = false,
    added = 0,
    removed = 0
  for (const body of patch.split('\n')) {
    const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(body)
    const open = oldLeft > 0 || nextLeft > 0
    if (range) {
      inHunk = true
      old = Number(range[1])
      oldLeft = Number(range[2] ?? 1)
      next = Number(range[3])
      nextLeft = Number(range[4] ?? 1)
      rows.push({ body, kind: 'hunk' })
    } else if (inHunk && !open && /^(diff --git |--- |\+\+\+ )/.test(body)) {
      inHunk = false
      rows.push({ body, kind: 'meta' })
    } else if (inHunk && body.startsWith('+')) {
      rows.push({ body, kind: 'added', next: next++ })
      nextLeft--
      added++
    } else if (inHunk && body.startsWith('-')) {
      rows.push({ body, kind: 'removed', old: old++ })
      oldLeft--
      removed++
    } else if (inHunk && (body.startsWith(' ') || (body === '' && open))) {
      rows.push({ body, kind: 'context', old: old++, next: next++ })
      oldLeft--
      nextLeft--
    } else if (body) {
      if (!body.startsWith('\\')) inHunk = false
      rows.push({ body, kind: 'meta' })
    }
  }
  return { rows, added, removed }
}

export type Line = {
  kind: 'context' | 'added' | 'removed'
  text: string
  old?: number
  next?: number
  marks?: [number, number][]
}
export type Hunk = {
  header: string
  /** Enclosing function or class, as Git reports it. */
  section: string
  oldStart: number
  nextStart: number
  /** First line after the hunk on each side. */
  oldEnd: number
  nextEnd: number
  lines: Line[]
  /** A patch with only this hunk, ready for `git apply`. */
  patch: string
}
export type FileDiff = {
  path: string
  from?: string
  change: 'add' | 'update' | 'delete' | 'rename'
  binary: boolean
  /** False when the source had no line numbers, as in some agent edits. */
  numbered: boolean
  added: number
  removed: number
  hunks: Hunk[]
  notes: string[]
}

const escapes: Record<string, number> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92
}
/** Git writes unusual names in quotes, with bytes as octal escapes. */
function unquote(value: string) {
  const quoted = /^"(.*)"$/.exec(value.replace(/\t$/, ''))
  if (!quoted) return value.replace(/\t$/, '')
  const encoder = new TextEncoder()
  const bytes = [...quoted[1].matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/g)].flatMap(
    ([, octal, short, plain]) =>
      octal
        ? [parseInt(octal, 8)]
        : short
          ? [escapes[short] ?? short.charCodeAt(0)]
          : [...encoder.encode(plain)]
  )
  return new TextDecoder().decode(new Uint8Array(bytes))
}
const side = (value: string) => {
  const path = unquote(value)
  return path === '/dev/null' ? '' : path.replace(/^[abciw]\//, '')
}

/** Parses a patch with one or more files. Accepts bare hunks and bare +/- lines from agents. */
export function parseDiff(patch: string, fallback = ''): FileDiff[] {
  // Git keeps its own headers in LF, so CR belongs to the file and has to stay in the patch.
  const windows = /^[^\n]*\r\n/.test(patch)
  patch = combined((windows ? patch.replace(/\r\n/g, '\n') : patch).replace(/\n$/, ''))
  if (!patch) return []
  if (!/^@@ -\d/m.test(patch) && !/^diff --git /m.test(patch))
    return [bare(patch.replace(/\r\n/g, '\n'), fallback)]
  const files: FileDiff[] = []
  let file: FileDiff | undefined
  let hunk: Hunk | undefined
  let head: string[] = []
  const begin = () => {
    head = []
    hunk = undefined
    file = {
      path: fallback,
      change: 'update',
      binary: false,
      numbered: true,
      added: 0,
      removed: 0,
      hunks: [],
      notes: []
    }
    files.push(file)
    return file
  }
  const { rows } = patchLines(patch)
  for (const row of rows) {
    if (row.kind === 'meta') {
      const line = row.body
      if (line.startsWith('\\')) {
        if (hunk) hunk.patch += line + '\n'
        continue
      }
      // Files without a "diff --git" line start at their "---" header.
      if (!file || line.startsWith('diff --git ') || (line.startsWith('--- ') && file.hunks.length))
        begin()
      head.push(line)
      const target = file!
      if (line.startsWith('diff --git ')) {
        const names = /^diff --git (?:"?a\/)(.*?)"? "?b\/(.*?)"?$/.exec(line)
        if (names) target.path = unquote('"' + names[2] + '"')
      } else if (line.startsWith('--- ')) {
        const name = side(line.slice(4))
        if (name) target.path = target.from ? target.path : name
        else target.change = 'add'
      } else if (line.startsWith('+++ ')) {
        const name = side(line.slice(4))
        if (name) target.path = name
        else target.change = 'delete'
      } else if (line.startsWith('new file')) target.change = 'add'
      else if (line.startsWith('deleted file')) target.change = 'delete'
      else if (line.startsWith('rename from ')) {
        target.change = 'rename'
        target.from = unquote(line.slice(12))
      } else if (line.startsWith('rename to ')) target.path = unquote(line.slice(10))
      else if (/^(Binary files|GIT binary patch)/.test(line)) target.binary = true
      else if (/^(old|new) mode /.test(line)) target.notes.push(line)
      continue
    }
    const target = file ?? begin()
    if (row.kind === 'hunk') {
      const parts = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(row.body)!
      // A side with no lines names the line before it.
      const oldStart = Number(parts[1]) + Number(parts[2] === '0')
      const nextStart = Number(parts[3]) + Number(parts[4] === '0')
      hunk = {
        header: row.body,
        section: parts[5].replace(/\r$/, ''),
        oldStart,
        nextStart,
        oldEnd: oldStart + Number(parts[2] ?? 1),
        nextEnd: nextStart + Number(parts[4] ?? 1),
        lines: [],
        patch: head.join('\n') + '\n' + row.body + '\n'
      }
      target.hunks.push(hunk)
      continue
    }
    if (!hunk) continue
    hunk.patch += (row.body || ' ') + '\n'
    if (row.kind === 'added') target.added++
    if (row.kind === 'removed') target.removed++
    hunk.lines.push({
      kind: row.kind,
      text: row.body.slice(1).replace(/\r$/, ''),
      old: row.old,
      next: row.next
    })
  }
  for (const entry of files) for (const part of entry.hunks) markWords(part.lines)
  return files
}

/** Cuts a multi-file patch into one patch per file. */
export function splitPatch(patch: string) {
  return patch
    .split(/^(?=diff --git )/m)
    .filter((part) => part.startsWith('diff --git '))
    .map((diff) => {
      const { path, change, added, removed, binary } = parseDiff(diff)[0]
      return { diff, path, change, added, removed, binary }
    })
}

/** Git shows a conflicted file against every parent at once ("@@@"). This keeps one column of signs. */
function combined(patch: string) {
  if (!/^diff --(cc|combined) /m.test(patch)) return patch
  const out: string[] = []
  let parents = 0
  let at = 0
  let start = [0, 0]
  let before = 0
  let after = 0
  const close = () => {
    if (parents) out[at] = `@@ -${start[0]},${before} +${start[1]},${after} @@`
    before = after = 0
  }
  for (const line of patch.split('\n')) {
    const name = /^diff --(?:cc|combined) (.*)$/.exec(line)
    const hunk = /^(@@@+) -(\d+).* \+(\d+)(?:,\d+)? @@@+/.exec(line)
    if (name) {
      close()
      parents = 0
      out.push(`diff --git a/${name[1]} b/${name[1]}`)
    } else if (hunk) {
      close()
      parents = hunk[1].length - 1
      start = [Number(hunk[2]), Number(hunk[3])]
      at = out.push('') - 1
    } else if (!parents || line.startsWith('\\')) out.push(line)
    else {
      const signs = line.slice(0, parents)
      const sign = signs.includes('-') ? '-' : signs.includes('+') ? '+' : ' '
      if (sign !== '+') before++
      if (sign !== '-') after++
      out.push(sign + line.slice(parents))
    }
  }
  close()
  return out.join('\n')
}

/** Agents sometimes send "-old +new" blocks without positions, or the raw content of a new file. */
function bare(patch: string, path: string): FileDiff {
  const source = patch.split('\n')
  const signed = source.every((line) => /^[-+ ]/.test(line) || !line)
  let lines: Line[] = source.map((line) =>
    signed
      ? {
          kind: line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : 'context',
          text: line.slice(1)
        }
      : { kind: 'added', text: line }
  )
  const removed = lines.filter((line) => line.kind === 'removed')
  const added = lines.filter((line) => line.kind === 'added')
  if (
    removed.length &&
    added.length &&
    removed.length * added.length < 4_000_000 &&
    !lines.some((l) => l.kind === 'context')
  )
    lines = common(
      removed.map((l) => l.text),
      added.map((l) => l.text)
    ).map(([kind, text]) => ({ kind, text }))
  markWords(lines)
  const count = (kind: Line['kind']) => lines.filter((line) => line.kind === kind).length
  return {
    path,
    change: removed.length ? (added.length ? 'update' : 'delete') : 'add',
    binary: false,
    numbered: false,
    added: count('added'),
    removed: count('removed'),
    hunks: [
      { header: '', section: '', oldStart: 0, nextStart: 0, oldEnd: 0, nextEnd: 0, lines, patch: '' }
    ],
    notes: []
  }
}

/** Longest common subsequence, returned as an edit script. */
function common(a: string[], b: string[]): [Line['kind'], string][] {
  const width = b.length + 1
  const table = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
  const out: [Line['kind'], string][] = []
  let i = 0,
    j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) (out.push(['context', a[i++]]), j++)
    else if (i < a.length && (j >= b.length || table[(i + 1) * width + j] >= table[i * width + j + 1]))
      out.push(['removed', a[i++]])
    else out.push(['added', b[j++]])
  }
  return out
}

/** Pairs replaced lines and marks the words that differ, unless the lines have little in common. */
function markWords(lines: Line[]) {
  for (let i = 0; i < lines.length;) {
    if (lines[i].kind !== 'removed') {
      i++
      continue
    }
    let middle = i
    while (lines[middle]?.kind === 'removed') middle++
    let end = middle
    while (lines[end]?.kind === 'added') end++
    // Uneven blocks pair badly line by line. Only the clear cases get word marks.
    const pairs = Math.min(middle - i, end - middle)
    if (pairs && (middle - i === end - middle || pairs <= 3))
      for (let n = 0; n < pairs; n++) pair(lines[i + n], lines[middle + n])
    i = Math.max(end, i + 1)
  }
}

const words = (text: string) => text.match(/[\p{L}\p{N}_$]+|\s+|[^\p{L}\p{N}_$\s]/gu) ?? []

function pair(before: Line, after: Line) {
  if (before.text.length > 600 || after.text.length > 600) return
  const a = words(before.text)
  const b = words(after.text)
  if (a.length > 240 || b.length > 240) return
  const script = common(a, b)
  const kept = script.reduce(
    (sum, [kind, text]) => sum + (kind === 'context' ? text.trim().length : 0),
    0
  )
  const size = Math.max(before.text.replace(/\s/g, '').length, after.text.replace(/\s/g, '').length)
  if (!size || kept / size < 0.4) return
  for (const [line, kind] of [
    [before, 'removed'],
    [after, 'added']
  ] as const) {
    const marks: [number, number][] = []
    let at = 0
    for (const [type, text] of script) {
      if (type !== kind && type !== 'context') continue
      if (type === kind) {
        const last = marks.at(-1)
        // Joins marks separated by a single space, so a changed phrase reads as one.
        if (last && line.text.slice(last[1], at).trim() === '' && at - last[1] < 2)
          last[1] = at + text.length
        else marks.push([at, at + text.length])
      }
      at += text.length
    }
    line.marks = marks.filter(([from, to]) => line.text.slice(from, to).trim())
  }
}
