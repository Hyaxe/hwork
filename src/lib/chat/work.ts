import type { Item, ItemOf } from '$lib/app/types'

export type Block =
  { kind: 'work'; id: string; items: Item[] } | { kind: 'item'; id: string; item: Item }

const quiet = new Set(['reasoning', 'command', 'tool', 'search', 'subagent'])
/** Resource results are the point of the answer, so they stand on their own instead of folding into the log. */
const isWork = (item: Item) =>
  quiet.has(item.kind) &&
  !(item.kind === 'tool' && item.resource) &&
  !(item.kind === 'subagent' && item.thread)
/** Its subagent has a row of its own right below. */
const repeats = (item: Item) =>
  item.kind === 'tool' && item.status !== 'failed' && /(^|_)delegate_task$/.test(item.name)

/** Consecutive tool activity folds into one log. Text, edits, plans and resource results keep their place. */
export function blocks(items: Item[]): Block[] {
  const result: Block[] = []
  for (const item of items) {
    if (item.kind === 'plan' || repeats(item)) continue
    if ('text' in item && !item.text && item.status !== 'running') continue
    const last = result.at(-1)
    if (isWork(item)) {
      if (last?.kind === 'work') last.items.push(item)
      else result.push({ kind: 'work', id: 'work-' + item.id, items: [item] })
    } else result.push({ kind: 'item', id: item.id, item })
  }
  return result
}

const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)

export function summarize(items: Item[]) {
  const commands = items.filter((i) => i.kind === 'command').length
  const searches = items.filter((i) => i.kind === 'search').length
  const tools = items.filter((i) => i.kind === 'tool').length
  const agents = items.filter((i) => i.kind === 'subagent').length
  const parts = [
    commands && 'ran ' + plural(commands, 'command'),
    tools && 'used ' + plural(tools, 'tool'),
    searches && 'searched ' + plural(searches, 'time'),
    agents && 'asked ' + plural(agents, 'subagent')
  ].filter(Boolean) as string[]
  const text = parts.length ? parts.join(', ') : 'thought it through'
  return text[0].toUpperCase() + text.slice(1)
}

export function describe(
  item: Item,
  stopped = false
): { verb: string; subject: string; mono: boolean } {
  switch (item.kind) {
    case 'command':
      return {
        verb:
          item.status === 'running'
            ? 'Running'
            : item.status === 'declined'
              ? stopped
                ? 'Stopped'
                : 'Declined'
              : 'Ran',
        subject: item.command.split('\n')[0],
        mono: true
      }
    case 'search':
      return {
        verb: item.status === 'running' ? 'Searching' : 'Searched',
        subject: item.query,
        mono: false
      }
    case 'subagent':
      return {
        verb: item.status === 'running' ? 'Subagent working' : 'Subagent',
        subject: item.title,
        mono: false
      }
    case 'tool':
      return describeTool(item)
    case 'reasoning':
      return {
        verb: item.status === 'running' ? 'Thinking' : 'Thought',
        subject: item.text.replace(/[*#`]/g, '').trim().split('\n')[0],
        mono: false
      }
    default:
      return { verb: item.kind, subject: '', mono: false }
  }
}

/** The arguments of a tool. Providers store them as JSON text. */
export function inputOf(item: ItemOf<'tool'>): Record<string, unknown> {
  let input = item.input
  if (typeof input === 'string')
    try {
      input = JSON.parse(input)
    } catch {}
  return input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
}

function describeTool(item: ItemOf<'tool'>) {
  const input = inputOf(item)
  const pick = (...keys: string[]) => {
    for (const key of keys) if (typeof input[key] === 'string') return input[key] as string
    return ''
  }
  const path = pick('file_path', 'path', 'filePath', 'notebook_path')
  const running = item.status === 'running'
  if (/^read/i.test(item.name) && path)
    return { verb: running ? 'Reading' : 'Read', subject: path, mono: true }
  if (/^(grep|glob|search|list|ls)/i.test(item.name))
    return {
      verb: running ? 'Searching' : 'Searched',
      subject: pick('pattern', 'query', 'path'),
      mono: true
    }
  if (/^web/i.test(item.name))
    return { verb: running ? 'Browsing' : 'Browsed', subject: pick('url', 'query'), mono: false }
  if (/(^|_)terminal_(run|read|input)$/.test(item.name)) {
    const read = item.name.endsWith('read')
    const run = item.name.endsWith('run')
    return {
      verb: read
        ? (running ? 'Reading' : 'Read') + ' the terminal'
        : run
          ? running
            ? 'Running'
            : item.status === 'failed'
              ? 'Did not run'
              : 'Ran'
          : running
            ? 'Typing'
            : 'Typed',
      subject: run
        ? pick('command').split('\n')[0]
        : [pick('text'), pick('key').replace('_', ' ')].filter(Boolean).join(' '),
      mono: true
    }
  }
  if (/(^|_)capture_page$/.test(item.name))
    return {
      verb: running
        ? 'Looking at the page'
        : item.status === 'failed'
          ? 'Did not see the page'
          : 'Looked at the page',
      subject: pick('url'),
      mono: true
    }
  const step = /(?:^|_)desktop_(screenshot|click|drag|type|key|scroll)$/.exec(item.name)?.[1]
  if (step) {
    const [now, done] = {
      screenshot: ['Looking at the desktop', 'Looked at the desktop'],
      click: ['Clicking', 'Clicked'],
      drag: ['Dragging', 'Dragged'],
      type: ['Typing', 'Typed'],
      key: ['Pressing', 'Pressed'],
      scroll: ['Scrolling', 'Scrolled']
    }[step]!
    return {
      verb: running ? now : item.status === 'failed' ? 'Did not ' + step : done,
      subject: pick('target', 'text', 'keys', 'direction').split('\n')[0],
      mono: false
    }
  }
  const name = item.name.replace(/^mcp__\w+?__/, '').replaceAll('_', ' ')
  return {
    verb: (item.server ? item.server + ' ' : '') + name,
    subject: path || pick('query', 'sql', 'command', 'description', 'title'),
    mono: true
  }
}

const runner =
  /(?<=^|[\s;&|"'(])(?:(?:npm|pnpm|yarn|bun|deno|cargo|go|dotnet|make|mvn|gradle|(?:\.\/)?gradlew|composer|flutter|swift|mix|rake)\s+(?:run\s+)?(?:t|(?:[\w-]+:)*(?:tests?|check|lint|build|vet|clippy|verify|typecheck|e2e|smoke)(?::[\w-]+)*)|node\s+(?:--[\w=-]+\s+)*--test|tsc|svelte-check|pytest|vitest|jest|eslint|mypy|ruff|phpunit|rspec)(?=$|[\s;&|"')])/gi
const prose = /\.(?:md|mdx|txt|rst)$/i
/**
 * Checks and pictures of a turn whose last run is older than its last edit, by the times that hwork
 * recorded. An edit that a shell command makes is not seen, and one of only prose does not count.
 */
export function outdated(items: Item[]): string[] {
  const edited = Math.max(
    0,
    ...items.map((i) =>
      i.kind === 'edit' && i.status === 'done' && !i.files.every((f) => prose.test(f.path))
        ? (i.finished ?? 0)
        : 0
    )
  )
  const last = new Map<string, number>()
  for (const item of items) {
    if (item.kind === 'command' && ['done', 'failed'].includes(item.status))
      for (const [check] of item.command.matchAll(runner))
        last.set(check.replace(/\s+/g, ' '), item.started ?? 0)
    if (item.kind === 'tool' && item.status === 'done' && /(^|_)capture_page$/.test(item.name))
      last.set('the picture of ' + describeTool(item).subject, item.started ?? 0)
  }
  return [...last].filter(([, started]) => started < edited).map(([name]) => name)
}

/** Accepts the runtime's result shape as an object or as JSON text. */
export function tableOf(
  output: unknown
): { columns: string[]; rows: unknown[][]; total?: number } | null {
  let value: any = output
  if (typeof value === 'string') {
    const start = value.indexOf('{')
    if (start < 0) return null
    try {
      value = JSON.parse(value.slice(start))
    } catch {
      return null
    }
  }
  value = value?.structuredContent ?? value?.result ?? value
  if (!Array.isArray(value?.columns) || !Array.isArray(value?.rows)) return null
  const columns = value.columns.map((c: any) => (typeof c === 'string' ? c : String(c?.name ?? '')))
  const rows = value.rows.map((r: any) => (Array.isArray(r) ? r : columns.map((c: string) => r?.[c])))
  return { columns, rows, total: value.total }
}

export const textOf = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (value == null) return ''
  const content = (value as any).content
  if (Array.isArray(content)) return content.map((c) => c?.text ?? '').join('\n')
  if (typeof (value as any).output === 'string') return (value as any).output
  return JSON.stringify(value, null, 2)
}
