import { tick } from 'svelte'
import { call, listen, connection } from '$lib/api'
import { preferences } from '$lib/settings/preferences.svelte'
import { Chat } from '$lib/chat/chat.svelte'
import { basename, providerNames } from './format'
import type {
  Area,
  Account,
  Limit,
  LimitStatus,
  Project,
  Provider,
  ProviderUpdates,
  Release,
  Resource,
  Settings,
  Thread,
  ThreadRow
} from './types'

export type Interaction = {
  id: string
  type: 'confirm' | 'pick' | 'password'
  title: string
  detail?: string
  confirm?: string
  tone?: 'default' | 'danger'
  kind?: 'folder' | 'file' | 'save'
  extensions?: string[]
  name?: string
  /** A password for one use, so there is nothing to remember. */
  temporary?: boolean
}
export type Toast = {
  id: number
  text: string
  tone: 'info' | 'error' | 'success'
  action?: { label: string; run: () => void }
}
export type PanelTab = 'changes' | 'files' | 'terminal' | 'resources' | 'tutor'
export type SettingsPage =
  'general' | 'projects' | 'appearance' | 'providers' | 'usage' | 'git' | 'shortcuts' | 'data'

type Remembered = {
  area: Area
  thread: string
  sidebar: number
  panel: number
  panelTab: PanelTab | null
  settings: Partial<Settings>
}
const memoryKey = 'hwork.ui.v2'

function remembered(): Partial<Remembered> {
  try {
    return JSON.parse(localStorage.getItem(memoryKey) ?? '{}')
  } catch {
    return {}
  }
}

/** One store for the shell and threads. Servers and Databases keep their own next to their screens. */
class App extends Chat {
  ready = $state(false)
  failure = $state('')
  area = $state<Area>('threads')
  settingsPage = $state<SettingsPage | null>(null)
  palette = $state(false)
  /** Cards of Learn mode that are due, and whether their dialog is open. */
  review = $state(0)
  reviewing = $state(false)
  sidebarWidth = $state(292)
  sidebarOpen = $state(true)
  panelWidth = $state(440)
  panelTab = $state<PanelTab | null>(null)
  /** Set when the person opens the terminal, so it starts a shell. Restoring the panel or switching threads does not. */
  startTerminal = false

  rows = $state<ThreadRow[]>([])
  folders = $state<string[]>([])
  projects = $state.raw<Record<string, Project>>({})
  limits = $state<Limit[]>([])
  limitStatus = $state<LimitStatus[]>([])
  accounts = $state.raw<Record<number, Account>>({})
  usage = $state<{ provider: number; tokens: number }[]>([])
  providers = $state<Provider[]>([])
  updates = $state.raw<ProviderUpdates>({ enabled: true, checking: false, rows: [] })
  /** Providers with a newer version, whether or not hwork can install it. */
  outdated = $derived(this.updates.enabled ? this.updates.rows.filter((row) => row.behind) : [])
  release = $state.raw<Release | null>(null)
  resources = $state<Resource[]>([])
  interactions = $state<Interaction[]>([])
  toasts = $state<Toast[]>([])
  now = $state(Date.now())
  /** The composer menu a shortcut asked for. */
  picker = $state<'' | 'model' | 'effort' | 'access'>('')
  /** The thread whose title is being edited in the sidebar. */
  renaming = $state('')
  /** The project whose settings are open. */
  editingProject = $state('')
  /** The chat beside a server, while it is on screen. */
  side = $state.raw<Chat | null>(null)

  /** Thread the selected subagent works for. */
  owner = $derived(this.rows.find((row) => row.id === this.current?.owner))
  workingCount = $derived(this.rows.filter((r) => r.status === 'working').length)
  waitingCount = $derived(this.rows.filter((r) => r.status === 'waiting').length)

  #listTimer: ReturnType<typeof setTimeout> | undefined
  #toast = 0

  home() {
    return this
  }
  get active() {
    return this.area === 'threads'
  }

  async start() {
    const saved = remembered()
    if (saved.area) this.area = saved.area
    if (saved.sidebar) this.sidebarWidth = saved.sidebar
    if (saved.panel) this.panelWidth = saved.panel
    if (saved.panelTab !== undefined) this.panelTab = saved.panelTab
    try {
      await this.refresh()
      const id = this.rows.some((r) => r.id === saved.thread) ? saved.thread : this.visible()[0]?.id
      if (id) await this.open(id, false)
      else await this.create('')
      if (saved.area) this.area = saved.area
      this.ready = true
      this.interactions = await call('ui', 'pending').catch(() => [])
      void this.loadProjects()
      void this.loadProviders()
      void this.loadResources()
      void this.checkLimits()
      void this.checkUpdates()
      void this.checkRelease()
    } catch (error) {
      this.failure = (error as Error).message
    }
  }

  listen() {
    const stop = listen((frame: any) => this.receive(frame))
    const clock = setInterval(() => (this.now = Date.now()), 15000)
    const visible = () =>
      document.visibilityState === 'visible' &&
      this.ready &&
      void (this.checkLimits(), this.checkUpdates(), this.checkRelease())
    const limits = setInterval(visible, 300000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      stop()
      clearInterval(clock)
      clearInterval(limits)
      document.removeEventListener('visibilitychange', visible)
    }
  }

  remember() {
    const value: Remembered = {
      area: this.area,
      thread: this.selected,
      sidebar: this.sidebarWidth,
      panel: this.panelWidth,
      panelTab: this.panelTab,
      settings: this.thread?.settings ?? {}
    }
    try {
      localStorage.setItem(memoryKey, JSON.stringify(value))
    } catch {
      return
    }
  }

  visible() {
    return this.rows.filter((row) => !row.archived && !row.owner && row.stage !== 'blank')
  }
  children(id: string) {
    return this.rows.filter((row) => row.owner === id && !row.helper).reverse()
  }
  /** A thread is as busy as its subagents, and one that waits for an answer comes first. */
  statusOf(row: ThreadRow): ThreadRow['status'] {
    const states = [row, ...this.children(row.id)].map((r) => r.status)
    return (['waiting', 'working'] as const).find((s) => states.includes(s)) ?? row.status
  }

  async refresh() {
    const list = await call('workspace', 'list')
    this.rows = list.items
    this.folders = list.folders
    this.limits = list.limits ?? []
    this.limitStatus = list.limitStatus ?? []
    this.accounts = list.accounts ?? {}
    this.usage = list.usage ?? []
    this.review = list.review ?? 0
  }

  /** The runtime skips providers it asked a few minutes ago, so this is cheap to call. */
  async checkLimits(force = false) {
    await call('workspace', 'usage', { force }).catch(() => {})
    await this.refresh().catch(() => {})
  }

  async loadProviders(refresh = false) {
    this.providers = await call('providers', 'catalog', { refresh }).catch(() =>
      providerNames.map((name, index) => ({
        index,
        name,
        installed: false,
        auth: 'unknown',
        models: []
      }))
    )
  }

  /** The runtime looks once an hour, so this is cheap to call. */
  async checkUpdates(force = false) {
    try {
      this.#updated(await call('providers', 'updates', { op: 'check', force }))
    } catch (error) {
      if (force) this.error(error)
    }
  }
  async updateProvider(provider: number, op: 'start' | 'cancel' = 'start') {
    try {
      this.#updated(await call('providers', 'updates', { op, provider }))
    } catch (error) {
      this.error(error)
    }
  }
  async updateProviders() {
    for (const row of this.outdated)
      if (row.canUpdate && !row.state?.active) await this.updateProvider(row.provider)
  }
  #updated(next: ProviderUpdates) {
    const before = this.updates
    this.updates = next
    for (const { provider, current, state } of next.rows) {
      if (state?.active || !before.rows.find((row) => row.provider === provider)?.state?.active)
        continue
      const name = providerNames[provider]
      if (state?.phase === 'done') {
        this.toast(name + ' updated to ' + current, 'success')
        void this.loadProviders()
      } else if (state?.phase === 'failed' && this.settingsPage !== 'providers')
        this.toast(name + ' could not be updated', 'error', {
          label: 'Details',
          run: () => (this.settingsPage = 'providers')
        })
    }
    this.#announce()
  }
  /** Mentions each version once. The status bar keeps showing it until it is installed. */
  #announce() {
    const fresh = this.outdated.filter((row) => row.canUpdate && !row.state)
    const key = 'hwork.updates.v1'
    try {
      const seen = JSON.parse(localStorage.getItem(key) ?? '{}')
      if (fresh.every((row) => seen[row.provider] === row.latest)) return
      for (const row of fresh) seen[row.provider] = row.latest
      localStorage.setItem(key, JSON.stringify(seen))
    } catch {
      return
    }
    if (this.settingsPage === 'providers') return
    const [first] = fresh
    this.toast(
      fresh.length === 1
        ? providerNames[first.provider] + ' ' + first.latest + ' is available'
        : 'Updates for ' + fresh.map((row) => providerNames[row.provider]).join(', '),
      'info',
      { label: 'View', run: () => (this.settingsPage = 'providers') }
    )
  }

  /** The runtime asks GitHub every few hours, so this is cheap to call. */
  async checkRelease(force = false) {
    try {
      this.#released(await call('release', 'update', { op: 'check', force }))
    } catch (error) {
      if (force) this.error(error)
    }
  }
  /** Closes hwork, replaces it and opens it again, once the replies in progress end. */
  async installRelease(op: 'install' | 'cancel' = 'install', now = false) {
    try {
      this.#released(await call('release', 'update', { op, now }))
    } catch (error) {
      this.error(error)
    }
  }
  #released(next: Release) {
    const before = this.release?.phase
    this.release = next
    if (next.phase === 'ready' && (before === 'downloading' || before === 'checking'))
      this.toast('hwork ' + next.latest + ' is ready to install', 'info', {
        label: 'Restart',
        run: () => void this.installRelease()
      })
    else if (next.phase === 'failed' && before === 'installing') this.toast(next.error!, 'error')
  }

  async loadResources() {
    const [servers, databases] = await Promise.all([
      call('servers', 'list').catch(() => []),
      call('databases', 'list').catch(() => [])
    ])
    this.resources = [
      ...servers.map((s: any) => ({
        kind: 'servers' as const,
        protocol: s.protocol,
        id: s.id,
        name: s.name,
        environment: s.environment ?? 'none',
        detail: s.username + '@' + s.host,
        connected: s.connected,
        labels: [s.folder, ...(s.tags ?? [])].join(' ')
      })),
      ...databases.map((d: any) => ({
        kind: 'databases' as const,
        id: d.id,
        name: d.name,
        environment: d.environment ?? 'none',
        detail: d.engine,
        connected: d.unlocked,
        labels: d.folder ?? ''
      }))
    ]
  }

  async loadProjects(refresh = false) {
    const list = await call<Project[]>('workspace', 'projects', { op: 'list', refresh }).catch(
      () => null
    )
    if (list) this.projects = Object.fromEntries(list.map((p) => [p.folder, p]))
  }
  /** What a folder is called everywhere in hwork. */
  projectName(folder: string) {
    return this.projects[folder]?.name || basename(folder)
  }
  async editProject(folder: string, patch: Partial<Pick<Project, 'name' | 'hue' | 'picture'>>) {
    try {
      const next = await call<Project>('workspace', 'projects', { op: 'edit', folder, ...patch })
      this.projects = { ...this.projects, [folder]: next }
      return true
    } catch (error) {
      this.error(error)
      return false
    }
  }
  /** Takes a project off the list. Its threads go to the archive and its files stay as they are. */
  async removeProject(folder: string) {
    try {
      const page = this.settingsPage
      const { archived } = await call('workspace', 'projects', { op: 'remove', folder })
      await this.refresh()
      if (this.current?.folder === folder) {
        const next = this.visible()[0]
        if (next) await this.open(next.id, false)
        else await this.create('')
        this.settingsPage = page
      }
      this.toast(
        'Project removed' +
          (archived ? '. ' + archived + (archived === 1 ? ' thread' : ' threads') + ' archived' : '')
      )
    } catch (error) {
      this.error(error)
    }
  }

  async open(id: string, focus = true) {
    this.area = 'threads'
    this.settingsPage = null
    if (id !== this.selected) {
      this.selected = id
      this.thread = null
    }
    await this.reload()
    void this.loadGrants()
    this.remember()
    if (focus) {
      await tick()
      this.focus()
    }
  }

  receive(frame: any) {
    switch (frame.event) {
      case 'item':
      case 'delta':
      case 'grants':
        return this.update(frame)
      case 'turn':
        this.#row(frame.thread, frame.turn.finished ? 'idle' : 'working')
        this.queueList()
        return this.update(frame)
      case 'request':
        this.#row(frame.request.thread, 'waiting')
        return this.update(frame)
      case 'request-closed':
      case 'thread':
        this.queueList()
        return this.update(frame)
      case 'threads':
        return this.queueList()
      case 'projects':
        return void this.loadProjects()
      case 'provider-updates':
        return this.#updated(frame.value)
      case 'release':
        return this.#released(frame.value)
      case 'servers':
      case 'databases':
        return void this.loadResources()
      case 'interaction':
        if (!this.interactions.some((i) => i.id === frame.request.id))
          this.interactions.push(frame.request)
        return
      case 'interaction-closed':
        this.interactions = this.interactions.filter((i) => i.id !== frame.id)
        return
      case 'notify':
        return this.#notify(frame)
      case 'connected':
        if (!this.ready) {
          this.failure = ''
          return void this.start()
        }
        this.update(frame)
        void this.loadProjects()
        void this.loadResources()
        void this.checkUpdates()
        void this.checkRelease()
        void this.refresh().catch(() => {})
        void call('ui', 'pending').then(
          (pending) => (this.interactions = pending),
          () => {}
        )
    }
  }

  #row(id: string, status: ThreadRow['status']) {
    const row = this.rows.find((r) => r.id === id)
    if (row) row.status = status
  }
  queueList() {
    clearTimeout(this.#listTimer)
    this.#listTimer = setTimeout(() => void this.refresh().catch(() => {}), 120)
  }
  #notify(frame: { title: string; body?: string; thread?: string }) {
    if (
      !preferences.values.notifications ||
      document.hasFocus() ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    )
      return
    const alert = new Notification(frame.title, { body: frame.body, silent: true })
    alert.onclick = () => {
      window.focus()
      if (frame.thread) void this.open(frame.thread)
    }
  }

  async create(folder = this.current?.folder ?? '') {
    const { current } = this
    if (current?.stage === 'blank' && !current.server && !current.archived && current.folder === folder)
      return this.open(current.id)
    try {
      const id = await call('workspace', 'new', {
        folder,
        provider: this.thread?.settings.provider ?? 0
      })
      await this.refresh()
      await this.open(id)
    } catch (error) {
      this.error(error)
    }
  }

  async addProject(scratch?: string) {
    try {
      const id = await call('workspace', 'project', {
        provider: this.thread?.settings.provider ?? 0,
        scratch
      })
      if (!id) return
      await this.refresh()
      await this.open(id)
    } catch (error) {
      this.error(error)
    }
  }

  async archive(row: ThreadRow) {
    await this.act('archive', {}, row.id)
    await this.refresh()
    if (!this.rows.find((r) => r.id === row.id)?.archived) return
    if (this.selected === row.id) {
      const next = this.visible()[0]
      if (next) await this.open(next.id, false)
      else await this.create('')
    }
    this.toast('Thread archived', 'info', {
      label: 'Undo',
      run: () => void this.act('archive', {}, row.id).then(() => this.open(row.id))
    })
  }

  async answer(id: string, value: unknown) {
    try {
      await call('ui', 'resolve', { id, value })
      this.interactions = this.interactions.filter((i) => i.id !== id)
    } catch (error) {
      this.error(error)
    }
  }

  /** Puts text from Servers, Databases or a file into the composer next to it, or the one in Threads. */
  async insert(text: string) {
    if (this.side?.active) return this.side.insert(text)
    this.area = 'threads'
    this.settingsPage = null
    await tick()
    await super.insert(text)
  }

  toast(text: string, tone: Toast['tone'] = 'info', action?: Toast['action']) {
    const id = ++this.#toast
    const others = this.toasts.filter((t) => t.text !== text || t.tone !== tone)
    this.toasts = [...others.slice(-2), { id, text, tone, action }]
    setTimeout(() => this.dismiss(id), tone === 'error' ? 8000 : 4000)
  }
  dismiss(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id)
  }
  error(error: unknown) {
    const text = error instanceof Error ? error.message : String(error)
    if (!/^(Cancelled|Read cancelled|Waiting for hwork to reconnect\.)$/i.test(text))
      this.toast(text, 'error')
  }
  go(area: Area) {
    this.area = area
    this.settingsPage = null
    this.remember()
  }
  togglePanel(tab: PanelTab) {
    if (this.panelTab === tab) this.panelTab = null
    else this.showPanel(tab)
    this.remember()
  }
  showPanel(tab: PanelTab) {
    this.startTerminal = tab === 'terminal'
    // Keys typed while the shell starts must not reach the composer.
    if (this.startTerminal) (document.activeElement as HTMLElement | null)?.blur()
    this.panelTab = tab
    this.remember()
  }
}

export const app = new App()
export { connection }
