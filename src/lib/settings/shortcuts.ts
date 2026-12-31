/** Pure key handling, so it can be tested without a browser. Storage lives in preferences.svelte.ts. */
/**
 * A browser keeps Ctrl+N, Ctrl+T, Ctrl+W and Ctrl+Tab for itself, so most defaults use Alt.
 * Actions under "Tabs" do what fits the open area, and those under "This thread" need Threads.
 */
export const actions = {
  palette: { label: 'Search everything', group: 'Navigate', keys: ['Ctrl+K', 'Ctrl+Shift+P'] },
  threads: { label: 'Go to Threads', group: 'Navigate', keys: ['Ctrl+1'] },
  servers: { label: 'Go to Servers', group: 'Navigate', keys: ['Ctrl+2'] },
  databases: { label: 'Go to Databases', group: 'Navigate', keys: ['Ctrl+3'] },
  filter: { label: 'Filter the sidebar', group: 'Navigate', keys: ['Alt+S'] },
  settings: { label: 'Open settings', group: 'Navigate', keys: ['Ctrl+,'] },
  projects: { label: 'Manage projects', group: 'Navigate', keys: ['Alt+P'] },
  usage: { label: 'Show usage', group: 'Navigate', keys: ['Alt+U'] },
  shortcuts: { label: 'Show keyboard shortcuts', group: 'Navigate', keys: ['Ctrl+/', 'F1'] },
  newThread: { label: 'New thread', group: 'Threads', keys: ['Ctrl+N', 'Ctrl+Shift+O'] },
  nextThread: { label: 'Next thread', group: 'Threads', keys: ['Alt+ArrowDown'] },
  previousThread: { label: 'Previous thread', group: 'Threads', keys: ['Alt+ArrowUp'] },
  waitingThread: { label: 'Next thread that needs you', group: 'Threads', keys: ['Alt+J'] },
  addProject: { label: 'Add a project folder', group: 'Threads', keys: ['Alt+O'] },
  compose: { label: 'Write a message', group: 'This thread', keys: ['Alt+L'] },
  model: { label: 'Choose the model', group: 'This thread', keys: ['Alt+M'] },
  effort: { label: 'Choose the reasoning effort', group: 'This thread', keys: ['Alt+E'] },
  access: { label: 'Choose what it may do', group: 'This thread', keys: ['Alt+A'] },
  stop: { label: 'Stop the reply', group: 'This thread', keys: ['Ctrl+.'] },
  latest: { label: 'Jump to the latest message', group: 'This thread', keys: ['Alt+End'] },
  rename: { label: 'Rename', group: 'This thread', keys: ['F2'] },
  pin: { label: 'Pin or unpin', group: 'This thread', keys: ['Alt+Shift+P'] },
  settle: { label: 'Settle or reopen', group: 'This thread', keys: ['Alt+Shift+S'] },
  archive: { label: 'Archive', group: 'This thread', keys: ['Alt+Shift+A'] },
  sidebar: { label: 'Show or hide the sidebar', group: 'Panels', keys: ['Ctrl+B'] },
  changes: { label: 'Show or hide changes', group: 'Panels', keys: ['Ctrl+Shift+G'] },
  files: { label: 'Show or hide files', group: 'Panels', keys: ['Ctrl+P'] },
  terminal: { label: 'Show or hide the terminal', group: 'Panels', keys: ['Ctrl+J'] },
  resources: { label: 'Show or hide server and database access', group: 'Panels', keys: ['Alt+G'] },
  newTab: { label: 'New query, terminal or thread', group: 'Tabs', keys: ['Alt+N'] },
  closeTab: { label: 'Close the tab or panel', group: 'Tabs', keys: ['Alt+W'] },
  reopenTab: { label: 'Reopen a closed query or table', group: 'Tabs', keys: ['Alt+Shift+T'] },
  nextTab: { label: 'Next tab', group: 'Tabs', keys: ['Alt+ArrowRight'] },
  previousTab: { label: 'Previous tab', group: 'Tabs', keys: ['Alt+ArrowLeft'] },
  connect: { label: 'New connection, server or project', group: 'Tabs', keys: ['Alt+Shift+N'] }
} as const satisfies Record<string, { label: string; group: string; keys: string[] }>

export type Action = keyof typeof actions
export type Bindings = Partial<Record<Action, string[]>>
export const actionIds = Object.keys(actions) as Action[]

/** Keys with a fixed meaning inside one part of the app. Listed for reference, not rebindable. */
export const fixed = [
  { label: 'Open a thread or tab by its position', keys: 'Alt+1 – 9', where: 'Everywhere' },
  { label: 'Close a dialog, menu or settings', keys: 'Escape', where: 'Everywhere' },
  { label: 'Switch what the thread may do', keys: 'Shift+Tab', where: 'Composer' },
  { label: 'Add to the running reply', keys: 'Ctrl+Enter', where: 'Composer' },
  { label: 'Bring back the last message', keys: '↑', where: 'Empty composer' },
  { label: 'Run the statement or selection', keys: 'Ctrl+Enter', where: 'SQL editor' },
  { label: 'Run all statements', keys: 'Ctrl+Shift+Enter', where: 'SQL editor' },
  { label: 'Format', keys: 'Alt+Shift+F', where: 'SQL editor' },
  { label: 'Cancel what is running', keys: 'Ctrl+.', where: 'Databases' },
  { label: 'Save the query or review row changes', keys: 'Ctrl+S', where: 'Databases' },
  { label: 'Filter rows', keys: 'Ctrl+F', where: 'Table' },
  { label: 'Add a row', keys: 'Alt+I', where: 'Table' },
  { label: 'Reload', keys: 'Alt+R', where: 'Table' },
  { label: 'Edit the cell', keys: 'Enter', where: 'Table' },
  { label: 'Send rows or the query to chat', keys: 'Alt+C', where: 'Databases' },
  { label: 'Split right', keys: 'Alt+Shift+Plus', where: 'Servers' },
  { label: 'Split down', keys: 'Alt+Shift+-', where: 'Servers' },
  { label: 'Move between split terminals', keys: 'Ctrl+Shift+Arrows', where: 'Servers' },
  { label: 'Show limits, cost or tokens', keys: 'L / C / T', where: 'Usage' },
  { label: 'Choose the period', keys: '1 – 5', where: 'Usage' },
  { label: 'Read again', keys: 'R', where: 'Usage' },
  { label: 'Copy, paste, find', keys: 'Ctrl+Shift+C / V / F', where: 'Terminal' },
  { label: 'Save the open file', keys: 'Ctrl+S', where: 'File editor' },
  { label: 'Find in the open file', keys: 'Ctrl+F', where: 'File editor' },
  { label: 'Commit staged changes', keys: 'Ctrl+Enter', where: 'Commit message' }
]

const editing = new Set([
  'Ctrl+A',
  'Ctrl+C',
  'Ctrl+V',
  'Ctrl+X',
  'Ctrl+Z',
  'Ctrl+Y',
  'Ctrl+Shift+Z',
  'Ctrl+S',
  'Ctrl+F',
  'Ctrl+Enter'
])
const system = new Set([
  'Ctrl+R',
  'Ctrl+Shift+R',
  'Ctrl+W',
  'Ctrl+Shift+W',
  'Ctrl+T',
  'Ctrl+Shift+T',
  'Ctrl+Shift+I',
  'Ctrl+Shift+J',
  'Alt+F4',
  'F5',
  'F12'
])

type KeyLike = Pick<KeyboardEvent, 'key'> &
  Partial<
    Pick<
      KeyboardEvent,
      | 'code'
      | 'ctrlKey'
      | 'metaKey'
      | 'altKey'
      | 'shiftKey'
      | 'repeat'
      | 'isComposing'
      | 'getModifierState'
    >
  >

/** Canonical name of a pressed chord, or undefined for a lone modifier or plain typing. */
export function chordOf(event: KeyLike): string | undefined {
  if (event.isComposing || event.getModifierState?.('AltGraph')) return
  let key = event.key
  if (!key || ['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Process', 'AltGraph'].includes(key)) return
  // Shift changes what a digit types, so digits are read from the physical key.
  const digit = /^Digit(\d)$/.exec(event.code ?? '')
  if (digit) key = digit[1]
  if (key === ' ') key = 'Space'
  if (key === '+') key = 'Plus'
  if (key.length === 1) key = key.toUpperCase()
  const mod = event.ctrlKey || event.metaKey
  if (!mod && !event.altKey && !/^F\d{1,2}$/.test(key)) return
  return (mod ? 'Ctrl+' : '') + (event.altKey ? 'Alt+' : '') + (event.shiftKey ? 'Shift+' : '') + key
}

/** Why a chord cannot be used, or an empty string. */
export function refusal(chord: string) {
  if (editing.has(chord)) return 'This key is used for editing text.'
  if (system.has(chord)) return 'The browser or Windows keeps this key.'
  return ''
}

export const keysFor = (action: Action, bindings: Bindings): readonly string[] =>
  bindings[action] ?? actions[action].keys

export const ownersOf = (chord: string, bindings: Bindings) =>
  actionIds.filter((action) => keysFor(action, bindings).includes(chord))

/** Assigns one chord to an action and takes it away from any other. */
export function assign(action: Action, chord: string, bindings: Bindings): Bindings {
  const next: Bindings = { ...bindings }
  for (const owner of ownersOf(chord, bindings))
    next[owner] = keysFor(owner, bindings).filter((key) => key !== chord)
  next[action] = [chord]
  return next
}

export function matchShortcut(
  event: KeyLike & { defaultPrevented?: boolean },
  bindings: Bindings
): Action | undefined {
  if (event.defaultPrevented || event.repeat) return
  const chord = chordOf(event)
  return chord ? ownersOf(chord, bindings)[0] : undefined
}

export function readBindings(input: unknown): Bindings {
  const result: Bindings = {}
  if (!input || typeof input !== 'object') return result
  for (const action of actionIds) {
    const value = (input as Record<string, unknown>)[action]
    if (
      Array.isArray(value) &&
      value.length <= 4 &&
      value.every((key) => typeof key === 'string' && key.length < 32 && !refusal(key))
    )
      result[action] = value
  }
  return result
}

/** "Ctrl+Shift+P" as shown in the interface. */
export const keyLabel = (chord: string) =>
  chord
    .replaceAll('+', ' ')
    .replace('Escape', 'Esc')
    .replace('Plus', '+')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓')
    .replace('ArrowLeft', '←')
    .replace('ArrowRight', '→')
