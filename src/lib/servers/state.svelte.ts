import { tick } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { call, connection, listen } from '$lib/api'
import { app } from '$lib/app/app.svelte'
import { Asker } from '$lib/terminal/asker.svelte'
import { TerminalCore } from '$lib/terminal/core.svelte'
import { blank, formatAddress, join, parent, type Address } from './address'
import { sizeOf, type Desktop } from './desktop.svelte'
import { explain, explainFile } from './problems'
import { hasFiles, hasShell } from './protocols'
import type {
  Auth,
  Draft,
  Entry,
  FileTab,
  DesktopTab,
  FilesTab,
  Layout,
  Problem,
  Server,
  Split,
  Tab,
  TerminalTab
} from './types'

const memoryKey = 'hwork.servers.v1'
const writeLimit = 131072
const uid = () => crypto.randomUUID()

/** One shell on a server and the display that shows it. */
export class Shell {
  readonly key: string
  readonly server: string
  terminal = $state('')
  phase = $state<'connecting' | 'live' | 'ended' | 'failed'>('connecting')
  /** Why an ended shell is over: the shell exited or the whole connection went away. */
  lost = $state(false)
  problem = $state<Problem | null>(null)
  /** A shell that has run once keeps its output on screen while it reconnects. */
  opened = $state(false)
  readonly core: TerminalCore
  attached = false
  ticket = 0

  constructor(server: string, key: string = uid()) {
    this.server = server
    this.key = key
    this.core = new TerminalCore({
      send: (text) => call('servers', 'input', { id: server, terminalId: this.terminal, text }),
      resize: (cols, rows) =>
        call('servers', 'resize', { id: server, terminalId: this.terminal, cols, rows }),
      ask: servers.asker.ask,
      restart: () => servers.restart(key),
      shortcut: (event) => servers.shortcut(event),
      fail: (error) => app.error(error)
    })
  }
}

/** The remote folder shown beside a server's terminals. */
export class Browser {
  readonly server: string
  path = $state('')
  home = $state('')
  entries = $state.raw<Entry[]>([])
  partial = $state(false)
  loading = $state(false)
  loaded = $state(false)
  error = $state('')
  selected = $state('')
  busy = $state('')
  progress = $state('')
  transferId = ''
  #ticket = 0

  constructor(server: string, path = '') {
    this.server = server
    this.path = path
  }
  request<T = any>(action: string, payload: Record<string, unknown>) {
    if (action === 'upload' || action === 'download') {
      this.transferId = crypto.randomUUID()
      payload = { ...payload, requestId: this.transferId }
    }
    return call<T>('servers', action, { id: this.server, ...payload })
  }
  async open(path = this.path, select = '') {
    const ticket = ++this.#ticket
    this.loading = true
    this.error = ''
    try {
      const result = await this.request('files', path ? { path } : {})
      if (ticket !== this.#ticket) return false
      if (!path) this.home = result.folder
      this.path = result.folder
      this.entries = result.entries
      this.partial = result.partial
      this.selected = select
      this.loaded = true
      servers.remember()
      return true
    } catch (error) {
      if (ticket === this.#ticket) this.error = explainFile(error)
      return false
    } finally {
      if (ticket === this.#ticket) this.loading = false
    }
  }
  /** Follows a folder reported by the shell, where ~ means the home folder. */
  async follow(folder: string) {
    if (/^~(?!\/|$)/.test(folder)) return
    if (folder.startsWith('~')) {
      if (!this.home) this.home = (await this.request('files', {}).catch(() => null))?.folder ?? ''
      if (!this.home) return
      folder = this.home + folder.slice(1)
    }
    if (folder !== this.path) await this.open(folder)
  }
  /** Runs one change and shows the folder again. */
  async change(label: string, run: () => Promise<unknown>, select = '') {
    if (this.busy) return false
    this.busy = label
    const folder = this.path
    try {
      if ((await run()) === false) return false
      if (this.path === folder) await this.open(folder, select)
      return true
    } catch (error) {
      app.toast(`${label} failed. ${explainFile(error)}`, 'error')
      return false
    } finally {
      this.busy = ''
      this.progress = ''
      this.transferId = ''
    }
  }
}

/** A remote text file open in a tab. */
export class Document {
  readonly server: string
  readonly path: string
  original = $state('')
  text = $state('')
  loading = $state(false)
  loaded = $state(false)
  saving = $state(false)
  error = $state('')
  /** Why the file can only be read. */
  locked = $state('')
  scroll = 0
  #newline = '\n'
  /** The machine this text came from. */
  #origin = ''

  constructor(server: string, path: string) {
    this.server = server
    this.path = path
  }
  get dirty() {
    return this.loaded && this.text !== this.original
  }
  #read() {
    return call<string>('servers', 'read', { id: this.server, path: this.path })
  }
  async load() {
    if (this.loading) return
    this.loading = true
    this.error = ''
    try {
      const raw = await this.#read()
      const windows = (raw.match(/\r\n/g) ?? []).length
      const breaks = (raw.match(/\r\n|\r|\n/g) ?? []).length
      this.#newline = windows ? '\r\n' : '\n'
      this.locked =
        new Blob([raw]).size >= writeLimit
          ? 'Only the first 128 KB are shown, so this file is read-only here.'
          : raw.includes('\ufffd')
            ? 'This file is not UTF-8, so saving it here would damage it.'
            : /\r(?!\n)/.test(raw) || (windows && windows !== breaks)
              ? 'This file mixes line endings, so it is read-only here.'
              : ''
      this.original = this.text = raw.replace(/\r\n?/g, '\n')
      this.#origin = servers.route(this.server)
      this.loaded = true
    } catch (error) {
      this.error = explainFile(error)
    } finally {
      this.loading = false
    }
  }
  /** The same open text under a new path. */
  at(path: string) {
    const next = new Document(this.server, path)
    if (!this.loaded) return next
    const { original, text, locked } = this
    Object.assign(next, { original, text, locked, loaded: true })
    next.#newline = this.#newline
    next.#origin = this.#origin
    return next
  }
  async save() {
    if (!this.dirty || this.saving || this.locked) return false
    const text = this.text
    const encode = (value: string) => value.replace(/\n/g, this.#newline)
    if (new Blob([encode(text)]).size > writeLimit) {
      app.toast('Files saved here can be up to 128 KB.', 'error')
      return false
    }
    this.saving = true
    try {
      const route = servers.route(this.server)
      if (
        this.#origin &&
        route !== this.#origin &&
        !(await servers.asker.ask({
          title: 'This server now points to another machine',
          detail: `You opened this file on ${this.#origin}. Saving writes it to ${route}.`,
          confirm: 'Save there',
          tone: 'danger'
        }))
      )
        return false
      const remote = await this.#read().catch((error) => {
        if (/no such file/i.test((error as Error).message)) return null
        throw error
      })
      if (
        remote !== encode(this.original) &&
        !(await servers.asker.ask({
          title:
            remote === null ? 'This file is gone from the server' : 'This file changed on the server',
          detail:
            remote === null
              ? 'Saving creates it again with your version.'
              : 'Someone saved another version after you opened it. Saving replaces it with yours.',
          confirm: remote === null ? 'Create file' : 'Replace',
          tone: remote === null ? 'default' : 'danger'
        }))
      )
        return false
      await call('servers', 'write', {
        id: this.server,
        path: this.path,
        text: encode(text),
        create: remote === null
      })
      this.original = text
      this.#origin = route
      return true
    } catch (error) {
      app.toast(`Could not save the file. ${explainFile(error)}`, 'error')
      return false
    } finally {
      this.saving = false
    }
  }
}

type Saved = {
  tabs?: Tab[]
  active?: string
  shells?: { key: string; server: string; terminal: string }[]
  filesOpen?: boolean
  statsOpen?: boolean
  filesWidth?: number
  chatOpen?: boolean
  chatWidth?: number
  chats?: Record<string, string>
  paths?: Record<string, string>
  collapsed?: string[]
  hiddenFiles?: boolean
  follow?: boolean
  quick?: Auth
}

export const isSplit = (layout: Layout): layout is Split => 'first' in layout
export function leaves(layout: Layout): string[] {
  return isSplit(layout) ? [...leaves(layout.first), ...leaves(layout.second)] : [layout.shell]
}

class Servers {
  list = $state<Server[]>([])
  loaded = $state(false)
  failure = $state('')
  tabs = $state<Tab[]>([])
  /** The open tab, or empty while a server's overview is shown. */
  active = $state('')
  /** The server whose overview is shown when no tab is open. */
  picked = $state('')
  filesOpen = $state(true)
  statsOpen = $state(true)
  filesWidth = $state(340)
  chatOpen = $state(false)
  chatWidth = $state(400)
  /** The thread left open beside each server. */
  chats = $state<Record<string, string>>({})
  collapsed = $state<string[]>([])
  hiddenFiles = $state(false)
  follow = $state(false)
  tunnelsOpen = $state(false)
  quick = $state<Auth>('password')
  dialog = $state<{ kind: 'edit'; draft: Draft } | { kind: 'import' } | null>(null)
  readonly shells = new SvelteMap<string, Shell>()
  /** Servers without terminals that are connecting or could not. */
  readonly links = new SvelteMap<string, { phase: 'connecting' | 'failed'; problem?: Problem }>()
  /** Why each remote desktop closed by itself, until it opens again. */
  readonly endings = new SvelteMap<string, Problem>()
  /** The remote desktop on screen. */
  desktop = $state.raw<Desktop>()
  /** Plain maps: views reach these through their own reactive fields. */
  readonly browsers = new Map<string, Browser>()
  readonly documents = new Map<string, Document>()
  readonly asker = new Asker()

  visible = $derived(this.list)
  tab = $derived(this.tabs.find((tab) => tab.id === this.active))
  shell = $derived(this.tab?.kind === 'terminal' ? this.shells.get(this.tab.focus) : undefined)
  /** The server that the files pane and the tunnels belong to. */
  current = $derived(
    this.find(
      this.tab && this.tab.kind !== 'terminal'
        ? this.tab.server
        : this.tab
          ? (this.shell?.server ?? '')
          : this.picked
    )
  )
  /** What each terminal tab is called: its server, numbered from the second one on. */
  titles = $derived.by(() => {
    const seen: Record<string, number> = {}
    const names: Record<string, string> = {}
    for (const tab of this.tabs) {
      if (tab.kind !== 'terminal') continue
      const id = this.shells.get(tab.focus)?.server ?? ''
      seen[id] = (seen[id] ?? 0) + 1
      names[tab.id] = (this.find(id)?.name ?? 'Terminal') + (seen[id] > 1 ? ' ' + seen[id] : '')
    }
    return names
  })
  folders = $derived(
    [...new Set(this.visible.map((s) => s.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  )

  #paths: Record<string, string> = {}
  #started: Promise<void> | undefined
  #ticket = 0
  #dialing = new Map<string, Promise<unknown>>()
  #refreshing: Promise<void> | undefined
  #again = false
  #restored = false

  find(id: string) {
    return this.list.find((server) => server.id === id)
  }
  /** Names one terminal the way its tab does, with its place when the tab is split. */
  title(key: string) {
    for (const tab of this.tabs) {
      if (tab.kind !== 'terminal') continue
      const keys = leaves(tab.layout)
      const at = keys.indexOf(key)
      if (at >= 0) return this.titles[tab.id] + (keys.length > 1 ? ', pane ' + (at + 1) : '')
    }
    return 'Terminal'
  }
  /** Whether a chat types in this terminal. */
  driven(shell?: Shell) {
    return (
      !!shell?.terminal &&
      !!this.find(shell.server)?.terminals.some((t) => t.id === shell.terminal && t.chat)
    )
  }
  toggleChat() {
    this.chatOpen = !this.chatOpen
    this.remember()
  }
  /** Shows a server with one of its chats beside the terminal. */
  async converse(id: string, thread: string) {
    await this.start()
    if (!this.find(id)) return void app.toast('That server is no longer saved.', 'error')
    this.chats[id] = thread
    this.chatOpen = true
    app.go('servers')
    this.pick(id)
    this.remember()
  }
  connecting(id: string) {
    for (const shell of this.shells.values())
      if (shell.server === id && shell.phase === 'connecting') return true
    return this.links.get(id)?.phase === 'connecting'
  }

  start() {
    return (this.#started ??= this.#start())
  }
  async #start() {
    listen((frame) => {
      if (frame.event === 'server-transfer') {
        const files = this.browsers.get(frame.id)
        if (files && files.transferId && files.transferId === frame.requestId)
          files.progress = (frame.total ? Math.floor((frame.bytes / frame.total) * 100) : 0) + '%'
      } else if (frame.event === 'term') {
        for (const shell of this.shells.values())
          if (shell.terminal === frame.id && shell.attached) shell.core.write(frame.data)
      } else if (frame.event === 'servers') void this.refresh()
    })
    addEventListener('beforeunload', (event) => {
      if (Array.from(this.documents.values()).some((file) => file.dirty)) event.preventDefault()
    })
    let lost = false
    connection.subscribe((state: string) => {
      if (state === 'lost') lost = true
      if (state !== 'open' || !lost) return
      lost = false
      for (const shell of this.shells.values()) shell.attached = false
      void this.refresh().then(() => {
        for (const shell of this.shells.values())
          if (shell.phase === 'live') void this.#attach(shell, true)
      })
    })
    const saved = this.#recall()
    await this.refresh()
    this.#restore(saved)
    this.#restored = true
  }

  #recall(): Saved {
    let saved: Saved = {}
    try {
      saved = JSON.parse(localStorage.getItem(memoryKey) ?? '{}')
    } catch {
      return {}
    }
    this.filesOpen = saved.filesOpen ?? true
    this.statsOpen = saved.statsOpen ?? true
    this.filesWidth = saved.filesWidth ?? 340
    this.chatOpen = saved.chatOpen ?? false
    this.chatWidth = saved.chatWidth ?? 400
    this.chats = saved.chats ?? {}
    this.collapsed = saved.collapsed ?? []
    this.hiddenFiles = saved.hiddenFiles ?? false
    this.follow = saved.follow ?? false
    this.quick = saved.quick ?? 'password'
    this.#paths = saved.paths ?? {}
    return saved
  }
  remember() {
    for (const [id, browser] of this.browsers) this.#paths[id] = browser.path
    const saved: Saved = {
      tabs: this.tabs,
      active: this.active,
      shells: Array.from(this.shells.values(), ({ key, server, terminal }) => ({
        key,
        server,
        terminal
      })),
      filesOpen: this.filesOpen,
      statsOpen: this.statsOpen,
      filesWidth: this.filesWidth,
      chatOpen: this.chatOpen,
      chatWidth: this.chatWidth,
      chats: this.chats,
      paths: this.#paths,
      collapsed: this.collapsed,
      hiddenFiles: this.hiddenFiles,
      follow: this.follow,
      quick: this.quick
    }
    try {
      localStorage.setItem(memoryKey, JSON.stringify(saved))
    } catch {
      return
    }
  }
  /** Brings back the tabs of the last page and picks up shells that are still running. */
  #restore(saved: Saved) {
    const known = new Set<string>()
    for (const row of saved.shells ?? []) {
      const server = this.find(row.server)
      if (!server) continue
      const shell = new Shell(row.server, row.key)
      this.shells.set(row.key, shell)
      known.add(row.terminal)
      if (server.terminals.some((t) => t.id === row.terminal)) {
        shell.terminal = row.terminal
        void this.#attach(shell, true)
      } else {
        shell.phase = 'ended'
        shell.lost = true
      }
    }
    const usable = (layout: Layout): Layout | null => {
      if (!isSplit(layout)) return this.shells.has(layout.shell) ? layout : null
      const first = usable(layout.first)
      const second = usable(layout.second)
      return first && second ? { ...layout, first, second } : (first ?? second)
    }
    const tabs: Tab[] = []
    for (const tab of saved.tabs ?? []) {
      if (tab.kind !== 'terminal') {
        if (this.find(tab.server)) tabs.push(tab)
        continue
      }
      const layout = usable(tab.layout)
      if (layout)
        tabs.push({
          ...tab,
          layout,
          focus: leaves(layout).includes(tab.focus) ? tab.focus : leaves(layout)[0]
        })
    }
    for (const server of this.list)
      for (const { id } of server.terminals) {
        if (known.has(id)) continue
        const shell = new Shell(server.id)
        shell.terminal = id
        this.shells.set(shell.key, shell)
        tabs.push({ id: uid(), kind: 'terminal', layout: { shell: shell.key }, focus: shell.key })
        void this.#attach(shell, true)
      }
    this.tabs = [...tabs, ...this.tabs]
    if (!this.active)
      this.active = tabs.some((t) => t.id === saved.active) ? saved.active! : (tabs[0]?.id ?? '')
  }

  /** Reloads the list. Calls made meanwhile share one follow-up reload. */
  refresh(): Promise<void> {
    if (this.#refreshing) {
      this.#again = true
      return this.#refreshing
    }
    return (this.#refreshing = (async () => {
      try {
        do {
          this.#again = false
          await this.#reload()
        } while (this.#again)
      } finally {
        this.#refreshing = undefined
      }
    })())
  }
  async #reload() {
    const ticket = ++this.#ticket
    try {
      const list = await call<Server[]>('servers', 'list')
      if (ticket !== this.#ticket) return
      this.list = list
      this.failure = ''
      this.loaded = true
    } catch (error) {
      this.failure = (error as Error).message
      return
    }
    for (const shell of this.shells.values()) {
      const server = this.find(shell.server)
      if (!server) this.#drop(shell.key)
      else if (shell.phase === 'live' && !server.terminals.some((t) => t.id === shell.terminal))
        this.#ended(shell, !server.connected)
    }
    this.#adopt()
    this.tabs = this.tabs.filter((tab) => tab.kind === 'terminal' || this.find(tab.server))
    if (this.active && !this.tab) this.active = this.tabs.at(-1)?.id ?? ''
  }
  /** Gives a tab to every terminal a chat opened, so its commands are always in sight. */
  #adopt() {
    if (!this.#restored) return
    const known = new Set(Array.from(this.shells.values(), (shell) => shell.terminal))
    for (const server of this.list)
      for (const { id, chat } of server.terminals) {
        if (!chat || known.has(id)) continue
        const shell = new Shell(server.id)
        shell.terminal = id
        this.shells.set(shell.key, shell)
        const tab: Tab = {
          id: uid(),
          kind: 'terminal',
          layout: { shell: shell.key },
          focus: shell.key
        }
        // It comes forward beside its chat, unless the person is typing in another terminal.
        const show =
          this.chatOpen &&
          this.current?.id === server.id &&
          this.chats[server.id] === chat &&
          !document.activeElement?.closest('.xterm')
        const after = this.tabs.findIndex((t) => t.id === this.active)
        this.tabs.splice(after < 0 ? this.tabs.length : after + 1, 0, tab)
        if (show) this.active = tab.id
        void this.#attach(shell, true)
        this.remember()
      }
  }
  #ended(shell: Shell, lost: boolean) {
    shell.phase = 'ended'
    shell.lost = lost
    shell.attached = false
    shell.terminal = ''
    shell.core.end()
    this.remember()
  }

  /* Opening shells */

  async #open(shell: Shell) {
    const ticket = ++shell.ticket
    const id = shell.server
    shell.phase = 'connecting'
    shell.problem = null
    try {
      const terminal = await this.#terminal(id)
      if (ticket !== shell.ticket)
        return void call('servers', 'closeTerminal', { id, terminalId: terminal }).catch(() => {})
      shell.terminal = terminal
      if (shell.opened)
        shell.core.end(
          'New session, ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        )
      await this.#attach(shell, false)
      if (this.shell === shell && app.area === 'servers') void tick().then(() => shell.core.focus())
    } catch (error) {
      if (ticket !== shell.ticket) return
      shell.phase = 'failed'
      shell.problem = explain(error, this.find(id))
    }
    this.remember()
  }
  /** Returns a shell of its own, connecting first when needed. Parallel requests share one sign-in. */
  async #terminal(id: string): Promise<string> {
    const running = this.#dialing.get(id)
    if (running) await running
    else if (!this.find(id)?.connected) {
      const dialing = call('servers', 'connect', { id })
      this.#dialing.set(id, dialing)
      try {
        await dialing
      } finally {
        this.#dialing.delete(id)
      }
      await this.refresh()
      const taken = new Set(Array.from(this.shells.values(), (shell) => shell.terminal))
      const free = this.find(id)?.terminals.find((t) => !t.chat && !taken.has(t.id))
      if (free) return free.id
    }
    return (await call('servers', 'terminal', { id })).id
  }
  async #attach(shell: Shell, reset: boolean) {
    const { terminal, ticket } = shell
    shell.attached = false
    shell.core.live = false
    try {
      const { output } = await call('servers', 'attach', { id: shell.server, terminalId: terminal })
      if (shell.terminal !== terminal || shell.ticket !== ticket) return
      shell.attached = true
      shell.phase = 'live'
      shell.opened = true
      shell.core.live = true
      void shell.core.replay(output, reset)
      shell.core.sync()
    } catch {
      if (shell.terminal === terminal) this.#ended(shell, !this.find(shell.server)?.connected)
    }
  }

  /** Connects a server without terminals, whose files or desktop show in a tab. */
  async link(id: string) {
    if (this.find(id)?.connected) return true
    if (this.links.get(id)?.phase === 'connecting') return false
    this.links.set(id, { phase: 'connecting' })
    this.endings.delete(id)
    const entry = this.links.get(id)
    try {
      await tick()
      // A desktop starts as large as the pane that waits for it.
      const pane = document.querySelector('[data-desktop]')
      await call('servers', 'connect', { id, size: pane ? sizeOf(pane) : undefined })
      if (this.links.get(id) === entry) this.links.delete(id)
      await this.refresh()
      return true
    } catch (error) {
      // A cancelled attempt also fails, and has nothing to say.
      if (this.links.get(id) === entry)
        this.links.set(id, { phase: 'failed', problem: explain(error, this.find(id)) })
      return false
    }
  }
  async unlink(id: string) {
    this.links.delete(id)
    await call('servers', 'disconnect', { id }).catch(() => {})
    await this.refresh()
  }
  /** Connects again without leaving the open tab, unless there is something to see to. */
  async reconnect(id: string) {
    if (hasShell(this.find(id)) || !(await this.link(id))) await this.launch(id)
  }

  /** Opens what a server offers: a new shell, its files or its desktop. */
  async launch(id: string) {
    const server = this.find(id)
    if (server && !hasShell(server)) {
      const kind = hasFiles(server) ? 'files' : 'desktop'
      const open = this.tabs.find((tab) => tab.kind === kind && tab.server === id)
      const tab: FilesTab | DesktopTab = { id: uid(), kind, server: id }
      if (!open)
        this.tabs.splice(
          this.tabs.findIndex((t) => t.id === this.active) + 1 || this.tabs.length,
          0,
          tab
        )
      this.show(open?.id ?? tab.id)
      if (this.links.get(id)?.phase !== 'connecting') await this.link(id)
      return
    }
    const shell = new Shell(id)
    this.shells.set(shell.key, shell)
    const tab: TerminalTab = {
      id: uid(),
      kind: 'terminal',
      layout: { shell: shell.key },
      focus: shell.key
    }
    const after = this.tabs.findIndex((t) => t.id === this.active)
    this.tabs.splice(after < 0 ? this.tabs.length : after + 1, 0, tab)
    this.show(tab.id)
    await this.#open(shell)
    return shell
  }
  async split(direction: Split['direction'], id?: string) {
    const tab = this.tab
    if (tab?.kind !== 'terminal') return void (id && (await this.launch(id)))
    const server = id ?? this.shell?.server
    if (!server) return
    const shell = new Shell(server)
    this.shells.set(shell.key, shell)
    const target = tab.focus
    const place = (layout: Layout): Layout =>
      isSplit(layout)
        ? { ...layout, first: place(layout.first), second: place(layout.second) }
        : layout.shell === target
          ? { id: uid(), direction, ratio: 0.5, first: layout, second: { shell: shell.key } }
          : layout
    tab.layout = place(tab.layout)
    tab.focus = shell.key
    shell.core.focus()
    await this.#open(shell)
  }
  /** Opens an ended shell again in the same place, with the others the same drop took down. */
  restart(key: string) {
    const shell = this.shells.get(key)
    if (!shell || shell.phase === 'live' || shell.phase === 'connecting') return
    const group = shell.lost
      ? Array.from(this.shells.values()).filter(
          (s) => s.server === shell.server && s.phase === 'ended' && s.lost
        )
      : []
    for (const item of new Set([shell, ...group])) void this.#open(item)
    shell.core.focus()
  }
  async cancel(key: string) {
    const shell = this.shells.get(key)
    if (!shell || shell.phase !== 'connecting') return
    shell.ticket++
    shell.phase = 'failed'
    shell.problem = { title: 'Connection cancelled', text: 'Nothing was opened on the server.' }
    if (!this.find(shell.server)?.connected)
      await call('servers', 'disconnect', { id: shell.server }).catch(() => {})
  }

  /* Tabs and panes */

  show(id: string) {
    this.active = id
    this.remember()
    const shell = this.shell
    if (shell) void tick().then(() => shell.core.focus())
  }
  /** Shows a server: its latest tab, or its overview when nothing is open. */
  pick(id: string) {
    this.picked = id
    const server = (tab: Tab) =>
      tab.kind === 'terminal' ? this.shells.get(tab.focus)?.server : tab.server
    if (this.tab && server(this.tab) === id) return
    this.active = this.tabs.findLast((tab) => server(tab) === id)?.id ?? ''
    this.remember()
  }
  focus(key: string) {
    if (this.tab?.kind === 'terminal' && this.tab.focus !== key) {
      this.tab.focus = key
      this.remember()
    }
  }
  /** Moves to the next pane of a split, in reading order. */
  step(offset: number) {
    if (this.tab?.kind !== 'terminal') return
    const keys = leaves(this.tab.layout)
    const next = keys[(keys.indexOf(this.tab.focus) + offset + keys.length) % keys.length]
    this.focus(next)
    this.shells.get(next)?.core.focus()
  }
  /** Moves to the next tab. */
  stepTab(offset: number) {
    const index = this.tabs.findIndex((t) => t.id === this.active)
    if (index >= 0) this.show(this.tabs[(index + offset + this.tabs.length) % this.tabs.length].id)
  }
  shortcut = (event: KeyboardEvent) => {
    if (event.altKey && event.shiftKey && !event.ctrlKey) {
      if (event.code === 'Equal') return (void this.split('right'), true)
      if (event.code === 'Minus') return (void this.split('down'), true)
    }
    if (
      event.ctrlKey &&
      event.shiftKey &&
      !event.altKey &&
      this.tab?.kind === 'terminal' &&
      isSplit(this.tab.layout)
    ) {
      if (event.code === 'ArrowLeft' || event.code === 'ArrowUp') return (this.step(-1), true)
      if (event.code === 'ArrowRight' || event.code === 'ArrowDown') return (this.step(1), true)
    }
    return false
  }
  move(id: string, before: string) {
    const from = this.tabs.findIndex((t) => t.id === id)
    const to = this.tabs.findIndex((t) => t.id === before)
    if (from < 0 || to < 0 || from === to) return
    this.tabs.splice(to, 0, ...this.tabs.splice(from, 1))
    this.remember()
  }
  #removeTab(id: string) {
    const index = this.tabs.findIndex((t) => t.id === id)
    if (index < 0) return
    this.tabs.splice(index, 1)
    if (this.active === id) this.active = (this.tabs[index] ?? this.tabs[index - 1])?.id ?? ''
  }
  /** Forgets a shell and gives its space to its neighbour. */
  #drop(key: string) {
    const shell = this.shells.get(key)
    if (!shell) return
    shell.ticket++
    this.shells.delete(key)
    shell.core.dispose()
    const without = (layout: Layout): Layout | null => {
      if (!isSplit(layout)) return layout.shell === key ? null : layout
      const first = without(layout.first)
      const second = without(layout.second)
      return first && second ? { ...layout, first, second } : (first ?? second)
    }
    for (const tab of this.tabs) {
      if (tab.kind !== 'terminal' || !leaves(tab.layout).includes(key)) continue
      const layout = without(tab.layout)
      if (!layout) this.#removeTab(tab.id)
      else {
        tab.layout = layout
        if (tab.focus === key) tab.focus = leaves(layout)[0]
      }
      break
    }
  }
  async closeShell(key: string) {
    const shell = this.shells.get(key)
    if (!shell) return
    const { server: id, terminal, phase } = shell
    if (phase === 'connecting') await this.cancel(key)
    this.picked = id
    this.#drop(key)
    this.remember()
    this.shell?.core.focus()
    if (phase === 'live')
      await call('servers', 'closeTerminal', { id, terminalId: terminal }).catch(() => {})
    await this.#release(id, terminal)
  }
  /** Ends a connection once nothing uses it any more. */
  async #release(id: string, closed = '') {
    await this.refresh()
    const server = this.find(id)
    if (!server?.connected || server.terminals.some((t) => t.id !== closed) || this.connecting(id))
      return
    if (this.tabs.some((tab) => tab.kind !== 'terminal' && tab.server === id)) return
    if (server.tunnels.length) return app.toast(`${server.name} stays connected for its tunnels.`)
    await call('servers', 'disconnect', { id }).catch(() => {})
  }
  async close(id: string) {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) return
    if (tab.kind === 'terminal') {
      for (const key of leaves(tab.layout)) await this.closeShell(key)
      return
    }
    const file = this.documents.get(tab.id)
    if (
      tab.kind === 'file' &&
      file?.dirty &&
      !(await this.asker.ask({
        title: 'Discard your changes?',
        detail: `${tab.path} has changes that are not on the server.`,
        confirm: 'Discard changes',
        tone: 'danger'
      }))
    )
      return
    this.picked = tab.server
    this.#removeTab(id)
    if (tab.kind !== 'file') {
      this.endings.delete(tab.server)
      if (this.links.get(tab.server)?.phase === 'connecting') await this.unlink(tab.server)
      else this.links.delete(tab.server)
    }
    this.documents.delete(tab.id)
    this.remember()
    await this.#release(tab.server)
  }

  /** The address of a server and of every jump host before it. */
  route(id: string): string {
    const hops: string[] = []
    for (
      let row = this.find(id);
      row && hops.length < 16;
      row = row.jumpId ? this.find(row.jumpId) : undefined
    )
      hops.push(`${row.username}@${row.host}:${row.port}`)
    return hops.join(' via ')
  }

  /* Files */

  browser(id: string) {
    let browser = this.browsers.get(id)
    if (!browser) this.browsers.set(id, (browser = new Browser(id, this.#paths[id] ?? '')))
    return browser
  }
  document(tab: FileTab) {
    const { path } = tab
    let file = this.documents.get(tab.id)
    if (file?.path !== path) this.documents.set(tab.id, (file = new Document(tab.server, path)))
    return file!
  }
  edit(server: string, path: string) {
    const open = this.tabs.find(
      (t): t is FileTab => t.kind === 'file' && t.server === server && t.path === path
    )
    if (open) return this.show(open.id)
    const tab: FileTab = { id: uid(), kind: 'file', server, path }
    this.documents.set(tab.id, new Document(server, path))
    this.tabs.splice(this.tabs.findIndex((t) => t.id === this.active) + 1 || this.tabs.length, 0, tab)
    this.show(tab.id)
  }
  /** Keeps open files pointing at an entry that was renamed or deleted. */
  moved(server: string, from: string, to: string | null) {
    for (const tab of [...this.tabs]) {
      if (
        tab.kind !== 'file' ||
        tab.server !== server ||
        (tab.path !== from && !tab.path.startsWith(from + '/'))
      )
        continue
      const file = this.documents.get(tab.id)
      if (!to) {
        if (!file?.dirty) this.#removeTab(tab.id)
        continue
      }
      tab.path = to + tab.path.slice(from.length)
      this.documents.set(tab.id, file?.at(tab.path) ?? new Document(server, tab.path))
    }
    this.remember()
  }

  /* Profiles */

  create(draft: Partial<Draft> = {}) {
    app.go('servers')
    this.dialog = { kind: 'edit', draft: { ...blank(), ...draft } }
  }
  editProfile(id: string, copy = false) {
    const row = this.find(id)
    if (!row) return
    const { name, protocol, security, host, port, username, auth, jumpId, folder, environment } = row
    this.create({
      ...(copy ? {} : { id }),
      name: copy ? name + ' copy' : name,
      protocol,
      security,
      host,
      port,
      username,
      auth,
      keyPath: row.keyPath,
      jumpId,
      folder,
      environment,
      tags: [...row.tags]
    })
  }
  /** Saves an address typed into the search field and connects to it. */
  async quickConnect(address: Address, auth: Auth) {
    const { protocol = 'ssh', security = null } = address
    if (protocol === 'ssh') this.quick = auth
    const known = this.visible.find(
      (s) =>
        s.host === address.host &&
        s.port === address.port &&
        s.username === address.username &&
        s.auth === auth &&
        s.protocol === protocol &&
        s.security === security &&
        !s.jumpId
    )
    if (known) return this.openServer(known.id)
    try {
      const row = await call<Server>('servers', 'save', {
        ...blank(),
        ...address,
        name: address.host,
        auth
      })
      await this.refresh()
      await this.launch(row.id)
    } catch (error) {
      app.error(error)
    }
  }
  async disconnect(id: string) {
    for (const shell of this.shells.values())
      if (shell.server === id && shell.phase === 'connecting') void this.cancel(shell.key)
    this.links.delete(id)
    await call('servers', 'disconnect', { id }).catch((error) => app.error(error))
    await this.refresh()
  }
  async trust(id: string) {
    try {
      if (!(await call('servers', 'trust', { id }))) return false
      await this.refresh()
      return true
    } catch (error) {
      app.error(error)
      return false
    }
  }
  async forget(id: string) {
    try {
      await call('servers', 'forget', { id })
      app.toast('Saved password forgotten. hwork asks again next time.', 'success')
    } catch (error) {
      app.error(error)
    }
    await this.refresh()
  }
  async remove(id: string) {
    const row = this.find(id)
    if (!row) return
    const users = this.visible.filter((s) => s.jumpId === id)
    if (users.length)
      return app.toast(
        `${row.name} is the jump host for ${users.map((s) => s.name).join(', ')}. Change that first.`,
        'error'
      )
    const ok = await this.asker.ask({
      title: `Remove ${row.name}?`,
      detail:
        'Its tabs close and hwork forgets what it saved about it: password, trusted key and tunnels. Nothing changes on the server.',
      confirm: 'Remove server',
      tone: 'danger'
    })
    if (!ok) return
    try {
      await call('servers', 'remove', { id })
      if (this.picked === id) this.picked = ''
      await this.refresh()
      this.remember()
    } catch (error) {
      app.error(error)
    }
  }
  copyAddress(row: Server) {
    void this.copy(formatAddress(row), 'Address copied.')
  }
  async copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text)
      app.toast(done, 'success')
    } catch {
      app.toast('The browser blocked the clipboard.', 'error')
    }
  }

  /* Calls from the rest of the app */

  /** Shows a server and connects to it when it has no terminal yet. Only SSH servers return a shell. */
  async openServer(id: string): Promise<Shell | undefined> {
    await this.start()
    if (!this.find(id)) return void app.toast('That server is no longer saved.', 'error')
    app.go('servers')
    if (!hasShell(this.find(id))) return void (await this.launch(id))
    if (this.shell?.server !== id) {
      const tab = this.tabs.findLast(
        (t) =>
          t.kind === 'terminal' && leaves(t.layout).some((key) => this.shells.get(key)?.server === id)
      )
      if (tab?.kind !== 'terminal') return this.launch(id)
      tab.focus = leaves(tab.layout).find((key) => this.shells.get(key)?.server === id)!
      this.show(tab.id)
    }
    const shell = this.shell!
    if (shell.phase === 'ended' || shell.phase === 'failed') await this.#open(shell)
    else if (shell.phase === 'connecting') await this.#settle(shell)
    shell.core.focus()
    return shell
  }
  #settle(shell: Shell) {
    return new Promise<void>((resolve) => {
      const stop = $effect.root(() => {
        $effect(() => {
          if (shell.phase === 'connecting' && this.shells.has(shell.key)) return
          queueMicrotask(() => stop())
          resolve()
        })
      })
    })
  }
  /** Shows a remote folder beside the terminal. A file opens in a tab next to its folder. */
  async openPath(id: string, path: string) {
    const shell = await this.openServer(id)
    if (hasShell(this.find(id)) ? shell?.phase !== 'live' : !this.find(id)?.connected) return
    this.filesOpen = true
    const browser = this.browser(id)
    if (await browser.open(path)) return
    const name = path.replace(/\/+$/, '').split('/').at(-1) ?? ''
    if (path !== '/' && (await browser.open(parent(path), name))) {
      if (browser.entries.some((entry) => entry.name === name && !entry.folder))
        this.edit(id, join(browser.path, name))
      else app.toast(`${path} is not on this server.`, 'error')
    }
  }
  /** Types a command into the server's terminal. Enter stays with the user. */
  async run(id: string, command: string) {
    const fresh = this.shell?.server !== id || this.shell.phase !== 'live'
    const shell = await this.openServer(id)
    if (shell?.phase !== 'live') return
    if (fresh) await shell.core.settled()
    await shell.core.type(command)
  }
}

export const servers = new Servers()
