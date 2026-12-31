const fs = require('node:fs/promises')
const path = require('node:path')

function context(value) {
  if (value === undefined) return []
  if (!Number.isInteger(value) || value < 0) throw Error('Invalid diff context.')
  return ['-U' + Math.min(100000, value)]
}

async function localFile(folder, name) {
  const target = path.resolve(folder, name)
  if (
    path.relative(folder, target).split(path.sep).join('/') !== name ||
    name.split('/').some((x) => !x || x === '..' || /^\.git$/i.test(x))
  )
    throw Error('Invalid project path.')
  const st = await fs.lstat(target)
  if (!st.isFile() || path.relative(target, await fs.realpath(target)))
    throw Error('Choose a regular project file.')
  return target
}

/** Changes whenever the file on disk is written or replaced. */
async function stamp(folder, name) {
  try {
    const st = await fs.lstat(path.resolve(folder, name), { bigint: true })
    return [st.dev, st.ino, st.size, st.mtimeNs].join(':')
  } catch {
    return 'missing'
  }
}

async function count(folder, item, cache) {
  item.added = item.removed = null
  try {
    const file = await localFile(folder, item.path)
    const st = await fs.stat(file, { bigint: true })
    const stamp = [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':')
    const cached = cache.get(file)
    if (cached?.stamp === stamp) {
      item.added = cached.lines
      item.removed = cached.lines === null ? null : 0
      return
    }
    function remember(lines) {
      if (cache.size >= 20000) cache.delete(cache.keys().next().value)
      cache.set(file, { stamp, lines })
    }
    const stream = require('node:fs').createReadStream(file)
    let lines = 0,
      last
    for await (const block of stream) {
      if (block.includes(0)) return remember(null)
      for (let i = block.indexOf(10); i >= 0; i = block.indexOf(10, i + 1)) lines++
      last = block.at(-1)
    }
    item.added = lines + Number(last !== undefined && last !== 10)
    item.removed = 0
    remember(item.added)
  } catch {
    /* File may have disappeared during status. */
  }
}

async function stats(run, folder, info, cache) {
  const changes = new Map(),
    pending = [],
    stamps = []
  let index = false,
    work = false
  for (const item of info.changes) {
    Object.assign(item, { stagedAdded: 0, stagedRemoved: 0, added: 0, removed: 0 })
    changes.set(item.path, item)
    if (item.index !== '.') index = true
    if (item.work !== '.') stamps.push(item)
    if (item.work === '?') pending.push(item)
    else if (item.work !== '.') work = true
  }
  async function diff(staged) {
    const fields = (
      await run(
        folder,
        [
          'diff',
          '--no-ext-diff',
          '--no-textconv',
          '--numstat',
          '-z',
          ...(staged ? ['--cached'] : []),
          '--'
        ],
        { limit: 16777216 }
      )
    ).split('\0')
    for (let i = 0; i < fields.length - 1; i++) {
      const [a, b, ...rest] = fields[i].split('\t')
      let name = rest.join('\t')
      if (!name) {
        i += 2
        name = fields[i]
      }
      const item = changes.get(name)
      if (!item) continue
      item[staged ? 'stagedAdded' : 'added'] = a === '-' ? null : Number(a)
      item[staged ? 'stagedRemoved' : 'removed'] = b === '-' ? null : Number(b)
    }
  }
  await Promise.all([
    index && diff(true),
    work && diff(false),
    ...Array.from({ length: Math.min(8, pending.length) }, async () => {
      while (pending.length) await count(folder, pending.pop(), cache)
    }),
    ...Array.from({ length: Math.min(8, stamps.length) }, async () => {
      for (let item; (item = stamps.pop());) item.stamp = await stamp(folder, item.path)
    })
  ])
  return info
}

const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/
const patchOptions = [
  '-c',
  'core.quotePath=false',
  'diff',
  '--src-prefix=a/',
  '--dst-prefix=b/',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv'
]

/**
 * Finds the hunk in the current diff, then aligns its line numbers with the side it applies to.
 * Git searches for matching text from those numbers, so a stale or shifted hunk could land elsewhere.
 */
async function locate(read, lines, reverse) {
  const wanted = lines.slice(1).join('\n')
  const place = range.exec(lines[0])
  for (const lead of [[], ['-U0']]) {
    let open = false,
      found = []
    const same = () => open && found.join('\n') === wanted
    for (const line of (await read(lead)).replace(/\n$/, '').split('\n')) {
      const at = range.exec(line)
      if (!at) {
        // A new file header cannot follow, because the diff names one path.
        if (open) found.push(line)
        continue
      }
      if (same()) break
      open = at[0] === place[0]
      found = []
    }
    if (!same()) continue
    const [, a, before = '1', b, after = '1'] = place
    const empty = (count) => Number(count === '0')
    const from = reverse ? Number(b) + empty(after) - empty(before) : Number(a)
    const to = reverse ? Number(b) : Number(a) + empty(before) - empty(after)
    return ['@@ -' + from + ',' + before + ' +' + to + ',' + after + ' @@', ...lines.slice(1)]
  }
  throw Error('This file changed. Refresh and check the change again.')
}

async function apply(run, folder, { path: name, patch, target }, read) {
  if (
    !['stage', 'unstage', 'discard'].includes(target) ||
    typeof patch !== 'string' ||
    patch.length > 524288 ||
    /[\0\r\n\\"]/.test(name) ||
    patch.includes('\0')
  )
    throw Error('Invalid patch.')
  const lines = patch.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const bad = () => {
    throw Error('Select one hunk from this file.')
  }
  if (lines[0]?.startsWith('diff --git ') && lines.shift() !== 'diff --git a/' + name + ' b/' + name)
    bad()
  const headers = []
  while (
    /^(?:(?:new file|deleted file) mode 100(?:644|755)|index [0-9a-f]+\.\.[0-9a-f]+(?: 100(?:644|755))?)$/.test(
      lines[0]
    )
  )
    headers.push(lines.shift())
  const from = lines.shift()?.replace(/\t$/, ''),
    to = lines.shift()?.replace(/\t$/, '')
  if (
    (from !== '--- a/' + name && from !== '--- /dev/null') ||
    (to !== '+++ b/' + name && to !== '+++ /dev/null') ||
    (from === '--- /dev/null' && to === '+++ /dev/null')
  )
    bad()
  if (
    !/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(lines[0]) ||
    lines.slice(1).some((line) => !/^[-+ ]|^\\ No newline at end of file$/.test(line))
  )
    bad()
  const input = [
    'diff --git a/' + name + ' b/' + name,
    ...headers,
    from + '\t',
    to + '\t',
    ...(await locate(read, lines, target !== 'stage')),
    ''
  ].join('\n')
  const args = [
    'apply',
    '--unidiff-zero',
    '--whitespace=nowarn',
    ...(target === 'discard' ? [] : ['--cached']),
    ...(target === 'stage' ? [] : ['--reverse'])
  ]
  const check = await run(folder, [...args, '--numstat', '-z', '-'], { input })
  if (
    !/^\d+\t\d+\t/.test(check) ||
    check.slice(check.indexOf('\t', check.indexOf('\t') + 1) + 1) !== name + '\0'
  )
    bad()
  await run(folder, [...args, '-'], { input })
}

async function change(run, folder, action, p, info) {
  const staged =
    action === 'unstage' ||
    (action === 'diff' && p.staged === true) ||
    (action === 'applyHunk' && p.target === 'unstage')
  const names = ['stage', 'unstage', 'discard'].includes(action) ? (p.paths ?? [p.path]) : [p.path]
  if (!Array.isArray(names) || !names.length) throw Error('Choose files first.')
  const byName = new Map(info.changes.map((c) => [c.path, c]))
  const paths = [],
    untracked = []
  for (const name of new Set(names)) {
    const item = byName.get(name)
    if (!item || name.includes('\uFFFD') || (staged ? item.index : item.work) === '.')
      throw Error('This file changed. Refresh before continuing.')
    if (action === 'discard' && p.expected) {
      const seen = p.expected.find?.((x) => x?.path === name)
      if (seen?.code !== item.work || seen.stamp !== (await stamp(folder, name)))
        throw Error('This file changed. Refresh and check it again.')
    }
    if (action === 'discard' && item.conflict) throw Error('Resolve conflicts first.')
    if (action === 'discard' && item.work === '?') untracked.push(await localFile(folder, name))
    else {
      if (staged && item.oldPath) paths.push(item.oldPath)
      paths.push(name)
    }
  }
  const read = async (lead) => {
    const opts = [...patchOptions, ...lead]
    if (!staged && byName.get(p.path).work === '?') {
      const file = await localFile(folder, p.path)
      if ((await fs.stat(file)).size > 512000)
        throw Error('Preview is limited to regular files up to 500 KB.')
      return run(folder, [...opts, '--no-index', '--', '/dev/null', p.path], {
        allow: [1],
        limit: 524288
      })
    }
    return run(folder, [...opts, ...(staged ? ['--cached'] : []), '--', ...paths], { limit: 524288 })
  }
  if (action === 'diff') return read(context(p.context))
  if (action === 'applyHunk') {
    await apply(run, folder, p, read)
    return true
  }
  if (paths.length) {
    const args = staged ? ['reset', '-q'] : action === 'discard' ? ['restore', '--worktree'] : ['add']
    await run(folder, [...args, '--pathspec-from-file=-', '--pathspec-file-nul'], {
      input: paths.join('\0') + '\0'
    })
  }
  for (const target of untracked) {
    const name = path.relative(folder, target).split(path.sep).join('/')
    const seen = p.expected?.find((x) => x.path === name)
    if (seen && seen.stamp !== (await stamp(folder, name)))
      throw Error('This file changed. Refresh and check it again.')
    await fs.unlink(target)
  }
  return true
}
module.exports = { context, stats, change }
