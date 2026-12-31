import { tick } from 'svelte'
import { databases } from '$lib/databases/state.svelte'
import { servers } from '$lib/servers/state.svelte'
import { actions, type Action } from '$lib/settings/shortcuts'
import { preferences } from '$lib/settings/preferences.svelte'
import { app, type PanelTab } from './app.svelte'

const panels: PanelTab[] = ['changes', 'files', 'terminal', 'resources']

/** Threads as the sidebar shows them, or by age while it is hidden. */
function order() {
  const shown = [...document.querySelectorAll<HTMLElement>('[data-thread]')].map(
    (n) => n.dataset.thread!
  )
  return shown.length ? shown : app.visible().map((row) => row.id)
}
function stepThread(by: number) {
  const ids = order()
  const at = ids.indexOf(app.owner?.id ?? app.selected)
  const next = ids[at < 0 ? 0 : (at + by + ids.length) % ids.length]
  if (next) void app.open(next)
}
function nextWaiting() {
  const waiting = app.visible().filter((row) => app.statusOf(row) === 'waiting')
  const next = waiting[(waiting.findIndex((row) => row.id === app.selected) + 1) % waiting.length]
  if (next) void app.open(next.id)
  else app.toast('No thread needs you.')
}
async function filterSidebar() {
  app.settingsPage = null
  app.sidebarOpen = true
  await tick()
  // Only the open area is shown, the others stay mounted and inert.
  document.querySelector<HTMLElement>('aside .stage:not([inert]) input')?.focus()
}
function tab(by: number) {
  if (app.area === 'databases') databases.step(by)
  else if (app.area === 'servers') servers.stepTab(by)
  else if (app.panelTab)
    app.showPanel(panels[(panels.indexOf(app.panelTab) + by + panels.length) % panels.length])
}
async function newTab() {
  const { area } = app
  if (area === 'threads') return app.create()
  // The area may still be loading what it lists.
  await (area === 'databases' ? databases : servers).start()
  if (area !== app.area) return
  if (area === 'databases') return databases.profiles.length ? databases.newQuery() : connect()
  return servers.current ? servers.launch(servers.current.id) : connect()
}
function closeTab() {
  if (app.area === 'databases') return databases.tab && databases.close(databases.tab.key)
  if (app.area === 'servers') return servers.active && servers.close(servers.active)
  return app.panelTab && app.togglePanel(app.panelTab)
}
function connect() {
  if (app.area === 'databases') databases.dialog = { kind: 'connection' }
  else if (app.area === 'servers') servers.create()
  else void app.addProject()
}
function position(index: number) {
  if (app.area === 'databases')
    return databases.tabs[index] && databases.select(databases.tabs[index].key)
  if (app.area === 'servers') return servers.tabs[index] && servers.show(servers.tabs[index].id)
  const id = order()[index]
  return id && app.open(id)
}
const panel = (name: PanelTab) => () => app.area === 'threads' && app.togglePanel(name)

/** The chat on screen: the one beside a server, or the open thread. */
const near = () => (app.side?.active ? app.side : app)
const besideServer: Action[] = ['compose', 'model', 'effort', 'stop', 'latest']

const run: Record<Action, () => unknown> = {
  palette: () => (app.palette = !app.palette),
  threads: () => app.go('threads'),
  servers: () => app.go('servers'),
  databases: () => app.go('databases'),
  filter: filterSidebar,
  settings: () => (app.settingsPage = app.settingsPage ? null : 'general'),
  projects: () => (app.settingsPage = 'projects'),
  usage: () => (app.settingsPage = 'usage'),
  shortcuts: () => (app.settingsPage = 'shortcuts'),
  newThread: () => app.create(),
  nextThread: () => stepThread(1),
  previousThread: () => stepThread(-1),
  waitingThread: nextWaiting,
  addProject: () => app.addProject(),
  compose: () => near().focus(),
  model: () => (app.picker = 'model'),
  effort: () => (app.picker = 'effort'),
  access: () => (app.picker = 'access'),
  stop: () => {
    const chat = near()
    return chat.running && chat.act('stop', { turn: chat.running.id })
  },
  latest: () => (near().latest = Date.now()),
  rename: () => {
    app.sidebarOpen = true
    app.renaming = app.selected
  },
  pin: () => app.act('pin', { value: !app.current?.pinned }),
  settle: () => app.act('settle', { value: !app.current?.settled }),
  archive: () => app.current && app.archive(app.current),
  sidebar: () => (app.sidebarOpen = !app.sidebarOpen),
  changes: panel('changes'),
  files: panel('files'),
  terminal: panel('terminal'),
  resources: panel('resources'),
  newTab,
  closeTab,
  reopenTab: () => app.area === 'databases' && databases.reopen(),
  nextTab: () => tab(1),
  previousTab: () => tab(-1),
  connect
}

/** Runs an action from a key, a menu or the palette. */
export function perform(action: Action) {
  const { group } = actions[action]
  if (group === 'This thread' && !near().thread) return
  if (['rename', 'pin', 'settle', 'archive'].includes(action) && app.owner) return
  return run[action]()
}

/** False while something in front has the keyboard, or where the action has nothing to act on. */
function allowed(action: Action | undefined, target: Element) {
  if (app.interactions.length) return false
  if (action === 'palette') return !target.closest('.xterm')
  if (document.querySelector('[role=dialog][data-state=open], [role=alertdialog][data-state=open]'))
    return false
  if (action === 'threads' || action === 'servers' || action === 'databases') return true
  if (target.closest('.xterm')) return false
  const group = action && actions[action].group
  if (action && app.side?.active && !app.settingsPage && besideServer.includes(action)) return true
  if (app.settingsPage) return group === 'Navigate' || group === 'Threads'
  return (
    !(group === 'This thread' || group === 'Panels') || app.area === 'threads' || action === 'sidebar'
  )
}

/** Keys that reach the window. A focused terminal keeps all but the area keys, an editor those with Ctrl. */
export function handleShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  const target = event.target as Element
  const digit = /^Digit([1-9])$/.exec(event.code)
  if (digit && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (app.settingsPage || !allowed(undefined, target)) return
    event.preventDefault()
    return void position(+digit[1] - 1)
  }
  const action = preferences.action(event)
  if (!action || !allowed(action, target)) return
  if (
    target.closest?.('.cm-editor') &&
    !event.altKey &&
    !['palette', 'threads', 'servers', 'databases'].includes(action)
  )
    return
  event.preventDefault()
  void perform(action)
}

/** Editors use Alt with the arrows for themselves, so tab keys are taken before they get there. */
export function handleTabShortcut(event: KeyboardEvent) {
  if (!(event.target as Element).closest?.('.cm-editor') || app.settingsPage) return
  const action = preferences.action(event)
  if (!action || actions[action].group !== 'Tabs' || !allowed(action, event.target as Element)) return
  event.preventDefault()
  event.stopPropagation()
  void perform(action)
}
