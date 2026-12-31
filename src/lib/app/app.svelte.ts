import { tick } from 'svelte'
import { call, listen, connection } from '$lib/api'
import { preferences } from '$lib/settings/preferences.svelte'
import { basename, providerNames } from './format'
import type {
  Area,
  Grant,
  Item,
  Account,
  Limit,
  LimitStatus,
  Project,
  Provider,
  Request,
  Resource,
  Settings,
  Thread,
  ThreadRow,
  Turn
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
export type PanelTab = 'changes' | 'files' | 'terminal' | 'resources'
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
class App {
  ready = $state(false)
  failure = $state('')
  area = $state<Area>('threads')
  settingsPage = $state<SettingsPage | null>(null)
  palette = $state(false)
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
  selected = $state('')
  thread = $state<Thread | null>(null)
  loadingThread = $state(false)
  resources = $state<Resource[]>([])
  grants = $state<Grant[]>([])
  interactions = $state<Interaction[]>([])
  toasts = $state<Toast[]>([])
  now = $state(Date.now())
  /** The composer menu a shortcut asked for. */
  picker = $state<'' | 'model' | 'effort' | 'access'>('')
  /** The thread whose title is being edited in the sidebar. */
  renaming = $state('')
  /** Set to scroll the open thread to its end. */
  latest = $state(0)
  /** The project whose settings are open. */
  editingProject = $state('')
  /** Text another screen wants in the composer. */
  insertion = $state<{ text: string; at: number } | null>(null)

  current = $derived(this.rows.find((row) => row.id === this.selected))
  provider = $derived(this.providers.find((p) => p.index === this.thread?.settings?.provider))
  running = $derived(this.thread?.history.findLast((turn) => !turn.task && !turn.finished))
  /** Thread the selected subagent works for. */
  owner = $derived(this.rows.find((row) => row.id === this.current?.owner))
  workingCount = $derived(this.rows.filter((r) => r.status === 'working').length)
  waitingCount = $derived(this.rows.filter((r) => r.status === 'waiting').length)

  #listTimer: ReturnType<typeof setTimeout> | undefined
  #threadTimer: ReturnType<typeof setTimeout> | undefined
  #toast = 0
  #loadTicket = 0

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
    } catch (error) {
      this.failure = (error as Error).message
    }
  }

  listen() {
    const stop = listen((frame: any) => this.receive(frame))
    const clock = setInterval(() => (this.now = Date.now()), 15000)
    const visible = () =>
      document.visibilityState === 'visible' && this.ready && void this.checkLimits()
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
    return this.rows.filter((row) => row.owner === id).reverse()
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

  async loadResources() {
    const [servers, databases] = await Promise.all([
      call('servers', 'list').catch(() => []),
      call('databases', 'list').catch(() => [])
    ])
    this.resources = [
      ...servers.map((s: any) => ({
        kind: 'servers' as const,
        id: s.id,
        name: s.name,
        environment: s.environment ?? 'none',
        detail: s.username + '@' + s.host,
        connected: s.connected
      })),
      ...databases.map((d: any) => ({
        kind: 'databases' as const,
        id: d.id,
        name: d.name,
        environment: d.environment ?? 'none',
        detail: d.engine,
        connected: d.unlocked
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

  async loadGrants() {
    const thread = this.selected
    const grants = await call('grants', 'list', { thread }).catch(() => [])
    if (thread === this.selected) this.grants = grants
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
      document.querySelector<HTMLElement>('[data-composer]')?.focus()
    }
  }

  async reload(options: { anchor?: string; direction?: 'older' | 'newer' } = {}) {
    const id = this.selected
    if (!id) return
    const ticket = ++this.#loadTicket
    this.loadingThread = !this.thread
    try {
      const next: Thread = await call('workspace', 'load', { id, ...options })
      if (ticket !== this.#loadTicket || id !== this.selected) return
      for (const turn of next.history) turn.items ??= []
      next.queue ??= []
      next.requests ??= []
      next.settings ??= { provider: next.provider, model: '', effort: '', access: 'ask' }
      if (options.direction === 'older' && this.thread)
        next.history = [...next.history, ...this.thread.history]
      this.thread = next
      const row = this.rows.find((r) => r.id === id)
      if (row) row.unread = 0
    } catch (error) {
      this.error(error)
    } finally {
      if (ticket === this.#loadTicket) this.loadingThread = false
    }
  }

  receive(frame: any) {
    switch (frame.event) {
      case 'item':
        return this.#item(frame.thread, frame.turn, frame.item)
      case 'delta':
        return this.#delta(frame.thread, frame.turn, frame.item, frame.text)
      case 'turn':
        return this.#turn(frame.thread, frame.turn)
      case 'request':
        this.#row(frame.request.thread, 'waiting')
        if (
          this.thread?.id === frame.request.thread &&
          !this.thread!.requests.some((r) => r.id === frame.request.id)
        )
          this.thread!.requests.push(frame.request)
        return
      case 'request-closed':
        if (this.thread?.id === frame.thread)
          this.thread!.requests = this.thread!.requests.filter((r) => r.id !== frame.id)
        return this.#queueList()
      case 'thread':
        if (frame.id === this.selected) this.#queueThread()
        return this.#queueList()
      case 'threads':
        return this.#queueList()
      case 'projects':
        return void this.loadProjects()
      case 'servers':
      case 'databases':
        return void this.loadResources()
      case 'grants':
        return void this.loadGrants()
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
        void this.loadGrants()
        void this.loadProjects()
        void this.loadResources()
        void this.refresh().catch(() => {})
        void this.reload()
        void call('ui', 'pending').then(
          (pending) => (this.interactions = pending),
          () => {}
        )
    }
  }

  #find(thread: string, turn: string) {
    return this.thread?.id === thread ? this.thread.history.find((t) => t.id === turn) : undefined
  }
  #item(thread: string, id: string, item: Item) {
    const turn = this.#find(thread, id)
    if (!turn) return this.thread?.id === thread ? this.#queueThread() : undefined
    const index = turn.items.findIndex((i) => i.id === item.id)
    if (index < 0) turn.items.push(item)
    else turn.items[index] = item
  }
  #delta(thread: string, id: string, item: string, text: string) {
    const target = this.#find(thread, id)?.items.find((i) => i.id === item)
    if (!target) return
    if (target.kind === 'command') target.output = (target.output ?? '') + text
    else if ('text' in target) target.text = (target.text ?? '') + text
  }
  #turn(thread: string, value: Turn) {
    this.#row(thread, value.finished ? 'idle' : 'working')
    this.#queueList()
    if (this.thread?.id !== thread) return
    const turn = this.#find(thread, value.id)
    if (turn) Object.assign(turn, { ...value, items: value.items ?? turn.items })
    else this.thread!.history.push({ ...value, items: value.items ?? [] })
  }
  #row(id: string, status: ThreadRow['status']) {
    const row = this.rows.find((r) => r.id === id)
    if (row) row.status = status
  }
  #queueList() {
    clearTimeout(this.#listTimer)
    this.#listTimer = setTimeout(() => void this.refresh().catch(() => {}), 120)
  }
  #queueThread() {
    clearTimeout(this.#threadTimer)
    this.#threadTimer = setTimeout(() => void this.reload(), 80)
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
    if (current?.stage === 'blank' && !current.archived && current.folder === folder)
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

  async configure(patch: Partial<Settings>) {
    if (!this.thread) return
    Object.assign(this.thread.settings, patch)
    await this.act('configure', { ...this.thread.settings })
  }

  async send(prompt: string, attachments: string[] = [], steer = false) {
    const thread = this.thread
    if (!thread) return false
    try {
      await call('workspace', 'send', { id: thread.id, prompt, attachments, steer })
      return true
    } catch (error) {
      this.error(error)
      return false
    }
  }

  async respond(request: Request, option: string, answers?: Record<string, string[]>) {
    await this.act('respond', { id: request.thread, request: request.id, option, answers })
  }

  /** Runs a thread action and reports a failure as a toast. */
  async act(action: string, payload: Record<string, unknown> = {}, id = this.selected) {
    try {
      const value = await call('workspace', action, { id, ...payload })
      this.#queueList()
      return value
    } catch (error) {
      this.error(error)
    }
  }

  async setGrant(resource: Pick<Resource, 'kind' | 'id'>, level: 'read' | 'write' | null, hours = 1) {
    try {
      const target = { thread: this.selected, kind: resource.kind, resource: resource.id }
      if (level)
        await call('grants', 'set', { ...target, level, expires: Date.now() + hours * 3600000 })
      else await call('grants', 'revoke', target)
      await this.loadGrants()
    } catch (error) {
      this.error(error)
    }
  }

  async answer(id: string, value: unknown) {
    try {
      await call('ui', 'resolve', { id, value })
      this.interactions = this.interactions.filter((i) => i.id !== id)
    } catch (error) {
      this.error(error)
    }
  }

  /** Puts text from Servers, Databases or a file into the current thread's composer. */
  async insert(text: string) {
    this.area = 'threads'
    this.settingsPage = null
    await tick()
    this.insertion = { text, at: Date.now() }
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
