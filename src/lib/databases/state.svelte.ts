import type { EditorState } from '@codemirror/state'
import { app } from '$lib/app/app.svelte'
import { attachToChat } from '$lib/chat/attach'
import type { Snippet } from '$lib/chat/snippet'
import { call, listen } from '$lib/api'
import { sessions, type Session } from './sessions.svelte'
import { changes, locate, tableName, type Problem, type Statement } from './sql'
import {
  engines,
  type Entry,
  type Filter,
  type GridColumn,
  type Hit,
  type Profile,
  type Result,
  type Row,
  type Scalar,
  type Sort,
  type Table
} from './types'

import { encode, decode } from './engine'
import type { TableIndexRow } from 'common/libs/tableIndexes'
import { groupTableIndexes } from 'common/libs/tableIndexes'
import type { QueryPlan } from 'common/interfaces/explain'
import type { TableField } from 'common/interfaces/antares'
import type { TableCount } from 'common/interfaces/tableApis'
import { bindSql, conditions, metadata, script, unpack, type Answer, type Data } from './query/data'
const memoryKey = 'hwork.databases.v1'
export const rowId = (key: unknown) => JSON.stringify(encode(key))
const text = (error: unknown) => (error instanceof Error ? error.message : String(error))
export const dismissed = (error: unknown) =>
  /^(cancell?ed|read cancell?ed|no password)/i.test(text(error))
const id = () => Math.random().toString(36).slice(2, 10)

/** One executed statement and whatever came back. */
export class Outcome {
  statement: Statement
  sql: string
  grid = $state<TableTab | null>(null)
  plan = $state.raw<QueryPlan | null>(null)
  saved = $state(false)
  query = ''
  schema = ''
  result = $state.raw<Result | null>(null)
  columns = $state.raw<GridColumn[]>([])
  problem = $state.raw<Problem | null>(null)
  cancelled = $state(false)
  sort = $state<Sort>(null)
  filter = $state('')
  selected = $state.raw<Set<Row>>(new Set())
  view = { top: 0, left: 0 }
  constructor(statement: Statement) {
    this.statement = statement
    this.sql = statement.sql
  }
}

export class QueryTab {
  readonly kind = 'query' as const
  key = id()
  connection = $state('')
  name = $state('')
  sql = $state('')
  schema = $state('')
  limit = $state(1000)
  manual = $state(false)
  transaction = $state(false)
  scriptTransaction = false
  settling = $state(false)
  cancelling = $state(false)
  saved = $state<{ key: string; sql: string } | null>(null)
  params = $state<Record<string, string>>({})
  outcomes = $state.raw<Outcome[]>([])
  dirtyRows = $derived(this.outcomes.some((o) => o.grid?.pending))
  shown = $state(0)
  running = $state<{ since: number; step: number; steps: number } | null>(null)
  /** Share of the height that belongs to the editor. */
  split = $state(0.42)
  editor: EditorState | null = null
  scroll = 0
  selection: { from: number; to: number } = { from: 0, to: 0 }

  outcome = $derived<Outcome | undefined>(this.outcomes[Math.min(this.shown, this.outcomes.length - 1)])
  names = $derived(bindSql(this.sql, databases.session(this.connection)?.client ?? 'sqlite').names)
  modified = $derived(
    this.transaction || this.dirtyRows || (!!this.saved && this.saved.sql !== this.sql)
  )
  title = $derived(this.name || headline(this.sql) || 'New query')
}

export type Insert = { id: string; row: (Scalar | undefined)[] }

export class TableTab {
  readonly kind = 'table' as const
  key = id()
  connection = $state('')
  table = $state('')
  schema = $state('')
  view = $state<'data' | 'structure' | 'ddl'>('data')
  fields = $state.raw<TableField[]>([])
  columns = $state.raw<GridColumn[]>([])
  info = $state.raw<Table | null>(null)
  modified = $state(false)
  raw = $state('')
  custom = $state(false)
  hidden = $state<string[]>([])
  interval = $state(0)
  page = $state(1)
  size = $state(500)
  queryResult = false
  afterSave?: () => void
  filters = $state<Filter[]>([])
  sort = $state<{ column: string; desc: boolean } | null>(null)
  rows = $state.raw<Row[]>([])
  names = $state.raw<string[]>([])
  total = $state<number | null>(null)
  more = $state(false)
  loading = $state<'first' | 'more' | null>(null)
  loaded = $state(false)
  since = $state(0)
  elapsed = $state(0)
  error = $state('')
  ddl = $state<string | null>(null)
  ddlError = $state('')
  selected = $state.raw<Set<Row>>(new Set())
  edits = $state<
    Record<
      string,
      { key: Record<string, Scalar>; before: Record<string, Scalar>; values: Record<string, Scalar> }
    >
  >({})
  deletes = $state<Record<string, { key: Record<string, Scalar> }>>({})
  inserts = $state.raw<Insert[]>([])
  failures = $state<Record<string, string>>({})
  applying = $state(false)
  /** The database these pending changes were made for. */
  endpoint = $state('')
  scroll = { top: 0, left: 0 }
  ticket = 0

  title = $derived(
    this.schema && databases.session(this.connection)?.can.schemas
      ? this.schema + '.' + this.table
      : this.table
  )
  pending = $derived(
    Object.keys(this.edits).filter((k) => !this.deletes[k]).length +
      Object.keys(this.deletes).length +
      this.inserts.length
  )
}

/** An object with its own editor. An empty name is a new one that is not created yet. */
export type ObjectType =
  | 'table'
  | 'view'
  | 'materializedView'
  | 'trigger'
  | 'triggerFunction'
  | 'function'
  | 'routine'
  | 'scheduler'
  | 'sequence'
  | 'userType'
export class ObjectTab {
  readonly kind = 'object' as const
  key = id()
  connection = $state('')
  type = $state<ObjectType>('view')
  schema = $state('')
  name = $state('')
  /** The table a trigger belongs to, on engines that need it. */
  table = $state('')
  /** Unsaved changes. Set by the editor. */
  modified = $state(false)
  title = $derived(this.name || 'New ' + objectNames[this.type])
}
export const objectNames: Record<ObjectType, string> = {
  table: 'table',
  view: 'view',
  materializedView: 'materialized view',
  trigger: 'trigger',
  triggerFunction: 'trigger function',
  function: 'function',
  routine: 'procedure',
  scheduler: 'event',
  sequence: 'sequence',
  userType: 'type'
}

export type Tool = 'diagram' | 'compare' | 'users' | 'processes' | 'variables'
export const toolNames: Record<Tool, string> = {
  diagram: 'Diagram',
  compare: 'Compare schemas',
  users: 'Users',
  processes: 'Processes',
  variables: 'Server variables'
}
export class ToolTab {
  readonly kind = 'tool' as const
  key = id()
  connection = $state('')
  tool = $state<Tool>('diagram')
  schema = $state('')
  title = $derived(toolNames[this.tool] + (this.schema ? ' ' + this.schema : ''))
}

export type Tab = QueryTab | TableTab | ObjectTab | ToolTab
/** One request to the runtime. The owner is the tab that can cancel it. */
type Job = {
  id: string
  connection: string
  owner: string
  action: string
  sent: boolean
  cancelled: boolean
}

function headline(sql: string) {
  const line = sql
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('/*'))
  if (!line) return ''
  if (line.startsWith('--')) return line.replace(/^--\s*/, '').slice(0, 40)
  const from = /\b(?:from|into|update|table)\s+(["'`[]?[\w.]+)/i
    .exec(sql)?.[1]
    ?.replace(/["'`[\]]/g, '')
  const verb = /^\w+/.exec(line)?.[0].toLowerCase()
  return from && verb
    ? verb === 'select' || verb === 'with'
      ? from
      : verb + ' ' + from
    : line.slice(0, 40)
}

type SchemaState = { tables: Table[]; loading: boolean; error: string; truncated: boolean }
export type Dialog =
  | { kind: 'connection'; profile?: Profile; duplicate?: boolean }
  | { kind: 'save'; tab: QueryTab }
  | { kind: 'review'; tab: TableTab }
  | { kind: 'close'; tab: TableTab }
  | { kind: 'remove'; profile: Profile }
  | { kind: 'clear'; profile: Profile }
  | { kind: 'discard'; tab: ObjectTab }
  | { kind: 'schema'; connection: string; schema?: string }
  | { kind: 'export' | 'import'; connection: string; schema: string; tables?: string[] }
  | { kind: 'copySchema'; connection: string; schema: string; tables?: string[] }
  | { kind: 'importFile'; connection: string; schema: string; table?: string }
  | { kind: 'fakeRows'; connection: string; schema: string; table: string }
  | { kind: 'attach' | 'extensions'; connection: string }

/** Everything the Databases area remembers. The shell, chat and command palette call openConnection, openTable and search. */
class Databases {
  profiles = $state<Profile[]>([])
  loaded = $state(false)
  failure = $state('')
  schemas = $state<Record<string, SchemaState>>({})
  libraries = $state<Record<string, Entry[]>>({})
  tabs = $state<Tab[]>([])
  active = $state('')
  expanded = $state<Record<string, boolean>>({})
  query = $state('')
  hits = $state.raw<Hit[]>([])
  searching = $state(false)
  dialog = $state<Dialog | null>(null)
  unlocking = $state('')
  /** Set to move the keyboard to a control once it exists. */
  focus = $state<{
    target: 'search' | 'editor' | 'param' | 'filter'
    name?: string
    at: number
  } | null>(null)
  /** Lets the sidebar write into the visible editor. */
  insertText: ((text: string) => void) | null = null

  tab = $derived(this.tabs.find((t) => t.key === this.active))

  #started: Promise<void> | null = null
  #queues = new Map<string, Promise<unknown>>()
  #jobs = new Set<Job>()
  #ticket = 0
  #search: ReturnType<typeof setTimeout> | undefined
  #closed: ReturnType<Databases['pack']>[] = []

  /* ----- Startup and memory ----- */

  start() {
    return (this.#started ??= this.#start())
  }
  async #start() {
    this.#restore()
    window.addEventListener('beforeunload', (event) => {
      if (!this.tabs.some((t) => t.kind === 'query' && (t.transaction || t.dirtyRows))) return
      event.preventDefault()
      event.returnValue = true
    })
    listen((frame: any) => {
      if (frame?.event === 'databases') void this.refresh()
      if (frame?.event === 'database-session' && frame.state === 'closed') {
        for (const tab of this.tabs) {
          if (tab.kind !== 'query' || tab.connection !== frame.id || !tab.transaction) continue
          tab.transaction = false
          tab.scriptTransaction = false
          app.toast('The session closed. Check transaction changes before continuing.', 'error')
        }
      }
      if (frame?.event === 'connected' && this.failure) void this.refresh()
    })
    $effect.root(() => {
      $effect(() => {
        const value = JSON.stringify({
          tabs: this.tabs.map((t) => this.pack(t)),
          active: this.active,
          expanded: this.expanded
        })
        const timer = setTimeout(() => {
          try {
            localStorage.setItem(memoryKey, value)
          } catch {
            return
          }
        }, 250)
        return () => clearTimeout(timer)
      })
    })
    await this.refresh()
    for (const profile of this.profiles)
      if (this.expanded[profile.id] && profile.unlocked) void this.browse(profile.id)
  }

  pack(tab: Tab) {
    if (tab.kind === 'query')
      return {
        kind: tab.kind,
        key: tab.key,
        connection: tab.connection,
        name: tab.name,
        sql: tab.sql,
        saved: $state.snapshot(tab.saved),
        params: $state.snapshot(tab.params),
        schema: tab.schema,
        limit: tab.limit,
        manual: tab.manual,
        split: tab.split
      }
    if (tab.kind === 'object')
      return {
        kind: tab.kind,
        key: tab.key,
        connection: tab.connection,
        type: tab.type,
        schema: tab.schema,
        name: tab.name,
        table: tab.table
      }
    if (tab.kind === 'tool')
      return {
        kind: tab.kind,
        key: tab.key,
        connection: tab.connection,
        tool: tab.tool,
        schema: tab.schema
      }
    return {
      kind: tab.kind,
      key: tab.key,
      connection: tab.connection,
      table: tab.table,
      schema: tab.schema,
      view: tab.view,
      raw: tab.raw,
      custom: tab.custom,
      hidden: $state.snapshot(tab.hidden),
      size: tab.size,
      filters: $state.snapshot(tab.filters),
      sort: $state.snapshot(tab.sort),
      edits: encode(tab.edits),
      deletes: encode(tab.deletes),
      endpoint: tab.endpoint
    }
  }
  #unpack(value: ReturnType<Databases['pack']>): Tab {
    const { kind, ...fields } = value
    if (value.kind === 'table')
      Object.assign(fields, { edits: decode(value.edits), deletes: decode(value.deletes) })
    const kinds = { query: QueryTab, table: TableTab, object: ObjectTab, tool: ToolTab }
    return Object.assign(new kinds[kind](), fields) as Tab
  }
  #restore() {
    try {
      const value = JSON.parse(localStorage.getItem(memoryKey) ?? '{}')
      this.tabs = (value.tabs ?? []).map((t: any) => this.#unpack(t))
      this.active = value.active ?? this.tabs[0]?.key ?? ''
      this.expanded = value.expanded ?? {}
    } catch {
      this.tabs = []
    }
  }

  /* ----- Connections ----- */

  profile(id: string | undefined) {
    return this.profiles.find((p) => p.id === id)
  }
  /** The engine session of a connection. */
  session(id: string | undefined): Session | undefined {
    const profile = this.profile(id)
    return profile && sessions.get(profile.id, profile.engine)
  }
  label(profile: Profile) {
    return engines[profile.engine].label
  }

  async refresh() {
    try {
      const list = await call<Profile[]>('databases', 'list')
      for (const profile of list) {
        profile.environment ??= 'none'
        profile.folder ??= ''
      }
      for (const old of this.profiles) {
        const next = list.find((p) => p.id === old.id)
        if (!next || (old.unlocked && !next.unlocked)) delete this.schemas[old.id]
      }
      this.profiles = list
      this.failure = ''
    } catch (error) {
      this.failure = text(error)
    } finally {
      this.loaded = true
    }
  }

  /** One request per connection at a time, so browsing never collides with a running query. */
  request<T>(
    connection: string,
    action: string,
    payload: Record<string, unknown> = {},
    owner = ''
  ): Promise<T> {
    const job: Job = {
      id: crypto.randomUUID(),
      connection,
      owner,
      action,
      sent: false,
      cancelled: false
    }
    this.#jobs.add(job)
    const before = this.#queues.get(connection) ?? Promise.resolve()
    const run = before
      .catch(() => {})
      .then(async () => {
        for (let attempt = 0; ; attempt++) {
          if (job.cancelled) throw new Error('Cancelled.')
          try {
            job.sent = true
            return await call<T>('databases', action, { id: connection, ...payload, request: job.id })
          } catch (error) {
            job.sent = false
            // The runtime runs two requests at a time across all connections.
            if (attempt > 60 || !/already running/i.test(text(error))) throw error
            await new Promise((resolve) => setTimeout(resolve, 100 + attempt * 20))
          }
        }
      })
    this.#queues.set(connection, run)
    const done = () => void this.#jobs.delete(job)
    run.then(done, done)
    return run
  }

  /** The runtime asks for the password when none is saved. This only learns whether it worked. */
  async unlock(connection: string) {
    const profile = this.profile(connection)
    if (!profile) return false
    if (this.session(connection)!.state === 'open') return true
    if (this.unlocking) return false
    this.unlocking = connection
    try {
      await this.session(connection)!.connect()
      profile.unlocked = true
      void this.loadLibrary(connection)
      return true
    } catch (error) {
      if (!dismissed(error)) app.error(error)
      return false
    } finally {
      this.unlocking = ''
    }
  }
  async lock(profile: Profile) {
    try {
      await call('databases', 'lock', { id: profile.id })
      profile.unlocked = false
      delete this.schemas[profile.id]
      for (const tab of this.tabs)
        if (tab.connection === profile.id) {
          if (tab.kind === 'query') tab.outcomes = []
          else if (tab.kind === 'table') {
            tab.rows = []
            tab.loaded = false
          }
        }
    } catch (error) {
      app.error(error)
    }
  }
  async test(profile: Profile) {
    try {
      if (!(await this.unlock(profile.id))) return
      await this.request(profile.id, 'test')
      app.toast(profile.name + ' is reachable', 'success')
    } catch (error) {
      app.error(error)
    }
  }
  async remove(profile: Profile) {
    try {
      if ((await call('databases', 'delete', { id: profile.id })) === false) return
      this.tabs = this.tabs.filter((t) => t.connection !== profile.id)
      if (!this.tab) this.active = this.tabs.at(-1)?.key ?? ''
      await this.refresh()
      app.toast('Removed ' + profile.name)
    } catch (error) {
      app.error(error)
    }
  }
  async edit(id: string, changed: Partial<Profile>) {
    try {
      await call('databases', 'edit', { id, ...changed })
      await this.refresh()
    } catch (error) {
      app.error(error)
    }
  }
  async addScratch() {
    try {
      const used = new Set(this.profiles.map((p) => p.name))
      let name = 'Scratch'
      for (let n = 2; used.has(name); n++) name = 'Scratch ' + n
      const profile = await call<Profile>('databases', 'add', {
        name,
        engine: 'sqlite',
        scratch: true,
        history: true
      })
      await this.refresh()
      this.openConnection(profile.id)
    } catch (error) {
      if (!dismissed(error)) app.error(error)
    }
  }

  /** Loads what the tree shows for a connection. */
  async browse(connection: string) {
    await this.loadLibrary(connection)
  }
  async toggle(connection: string) {
    const open = !this.expanded[connection]
    this.expanded[connection] = open
    if (!open) return
    void this.loadLibrary(connection)
    await this.unlock(connection)
  }

  async loadLibrary(connection: string) {
    try {
      this.libraries[connection] = await call<Entry[]>('databases', 'library', { id: connection })
    } catch {
      this.libraries[connection] ??= []
    }
  }
  find(connection: string, table: string, schema?: string) {
    const tables = this.schemas[connection]?.tables ?? []
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    return (
      tables.find((t) => t.name === table && (schema === undefined || t.schema === schema)) ??
      tables.find((t) => same(t.name, table) && (!schema || same(t.schema, schema)))
    )
  }

  /* ----- Search ----- */

  /** Shows results for `text` in the sidebar and returns them. */
  async search(value: string): Promise<Hit[]> {
    app.go('databases')
    this.query = value
    this.focus = { target: 'search', at: Date.now() }
    await this.start()
    return this.lookup(value)
  }
  type(value: string) {
    this.query = value
    clearTimeout(this.#search)
    this.searching = !!value.trim()
    this.#search = setTimeout(() => void this.lookup(value), 90)
  }
  async lookup(value: string): Promise<Hit[]> {
    clearTimeout(this.#search)
    const ticket = ++this.#ticket
    const words = value.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) {
      this.hits = []
      this.searching = false
      return []
    }
    this.searching = true
    const connections: Hit[] = this.profiles
      .filter((p) =>
        words.every((w) =>
          [p.name, p.folder, p.host, p.database, engines[p.engine].label]
            .join(' ')
            .toLowerCase()
            .includes(w)
        )
      )
      .map((p) => ({ id: p.id, kind: 'connection', title: p.name }))
    try {
      const found = await call<Hit[]>('databases', 'search', { text: value.trim() })
      if (ticket === this.#ticket) this.hits = [...connections, ...found]
      return [...connections, ...found]
    } catch {
      if (ticket === this.#ticket) this.hits = connections
      return connections
    } finally {
      if (ticket === this.#ticket) this.searching = false
    }
  }
  openHit(hit: Hit) {
    if (hit.kind === 'connection') return this.openConnection(hit.id)
    if (hit.kind === 'table' || hit.kind === 'column')
      return this.openTable(hit.id, hit.table ?? hit.title, hit.schema)
    if (hit.kind === 'saved' && hit.key)
      return this.openEntry(hit.id, { id: hit.key, title: hit.title, sql: hit.sql ?? '' })
    this.openConnection(hit.id, hit.sql)
  }

  /* ----- Tabs ----- */

  add(tab: Tab) {
    const index = this.tabs.findIndex((t) => t.key === this.active)
    this.tabs.splice(index < 0 ? this.tabs.length : index + 1, 0, tab)
    this.select(tab.key)
    return this.tabs.find((t) => t.key === tab.key) as Tab
  }
  select(key: string) {
    this.active = key
  }
  step(by: number) {
    if (!this.tabs.length) return
    const index = this.tabs.findIndex((t) => t.key === this.active)
    this.select(this.tabs[(index + by + this.tabs.length) % this.tabs.length].key)
  }
  move(key: string, before: string) {
    const from = this.tabs.findIndex((t) => t.key === key)
    const to = this.tabs.findIndex((t) => t.key === before)
    if (from < 0 || to < 0 || from === to) return
    const [tab] = this.tabs.splice(from, 1)
    this.tabs.splice(to, 0, tab)
  }
  close(key: string, force = false) {
    const index = this.tabs.findIndex((t) => t.key === key)
    const tab = this.tabs[index]
    if (!tab) return
    if (tab.kind === 'table' && tab.applying) return app.toast('Wait for the save to finish.')
    if (tab.kind === 'table' && tab.pending && !force) {
      this.select(key)
      this.dialog = { kind: 'close', tab }
      return
    }
    if (tab.kind === 'object' && tab.modified && !force) {
      this.select(key)
      this.dialog = { kind: 'discard', tab }
      return
    }
    if (
      tab.kind === 'table' &&
      tab.modified &&
      !force &&
      !window.confirm('Discard changes to the table structure?')
    )
      return
    if (tab.kind === 'query') {
      if (tab.running || tab.settling || tab.outcomes.some((o) => o.grid?.applying))
        return app.toast('Wait for the running action or cancel it first.')
      if (tab.dirtyRows && !force && !window.confirm('Discard unsaved row changes?')) return
      if (
        tab.transaction &&
        !force &&
        !window.confirm('Roll back the open transaction and close this tab?')
      )
        return
      const session = this.session(tab.connection)
      if (session?.state === 'open') void this.release(tab, session).catch((e) => app.error(e))
    }
    if (tab.kind !== 'query' ? tab.kind !== 'object' || tab.name : tab.sql.trim())
      this.#closed = [...this.#closed.slice(-9), this.pack(tab)]
    this.tabs.splice(index, 1)
    if (this.active === key) this.active = (this.tabs[index] ?? this.tabs[index - 1])?.key ?? ''
  }

  closeOthers(key: string) {
    for (const tab of [...this.tabs]) if (tab.key !== key) this.close(tab.key)
  }
  reopen() {
    const value = this.#closed.pop()
    if (value && this.profile(value.connection)) this.add(this.#unpack({ ...value, key: id() }))
  }

  /* ----- Entry points ----- */

  /** Opens a connection, optionally with SQL. `run` runs it in read mode, so changes always wait for the user. */
  openConnection(connection: string, sql?: string, run = false): Promise<void> {
    app.go('databases')
    return this.start().then(async () => {
      if (!this.profile(connection)) return app.toast('This connection no longer exists.', 'error')
      this.expanded[connection] = true
      const same = (t: Tab) =>
        t.kind === 'query' && t.connection === connection && (sql === undefined || t.sql === sql)
      const found = (this.tab && same(this.tab) ? this.tab : this.tabs.findLast(same)) as
        QueryTab | undefined
      if (found) this.select(found.key)
      const tab = found ?? this.newQuery(connection, sql ?? '')
      if (!tab) return
      void this.loadLibrary(connection)
      if (await this.unlock(connection)) {
        if (run && sql?.trim()) await this.run(tab, { all: true })
      }
    })
  }

  defaultSchema(session: Session) {
    return (
      this.profile(session.id)?.schema ||
      session.can.defaultSchema ||
      session.schema('main')?.name ||
      session.schemas[0]?.name ||
      ''
    )
  }

  /** Opens the rows of a table, optionally filtered. */
  openTable(connection: string, table: string, schema?: string, filters: Filter[] = []): Promise<void> {
    app.go('databases')
    return this.start().then(async () => {
      if (!this.profile(connection)) return app.toast('This connection no longer exists.', 'error')
      if (!(await this.unlock(connection))) return
      const session = this.session(connection)!
      const info = { name: table, schema: schema || this.defaultSchema(session) }
      const same = JSON.stringify(filters)
      const found = this.tabs.find(
        (t): t is TableTab =>
          t.kind === 'table' &&
          t.connection === connection &&
          t.table === info.name &&
          t.schema === info.schema &&
          (!filters.length || JSON.stringify(t.filters) === same)
      )
      if (found) {
        found.view = 'data'
        return this.select(found.key)
      }
      const tab = new TableTab()
      Object.assign(tab, { connection, table: info.name, schema: info.schema, filters })
      this.add(tab)
    })
  }

  /** Opens the editor of an object. Without a name it creates one. Tables with a name open in openTable. */
  openObject(connection: string, type: ObjectType, schema: string, name = '', table = '') {
    app.go('databases')
    const found = this.tabs.find(
      (t): t is ObjectTab =>
        t.kind === 'object' &&
        !!name &&
        t.connection === connection &&
        t.type === type &&
        t.schema === schema &&
        t.name === name &&
        t.table === table
    )
    if (found) return this.select(found.key)
    this.add(Object.assign(new ObjectTab(), { connection, type, schema, name, table }))
  }
  openTool(connection: string, tool: Tool, schema = '') {
    app.go('databases')
    const found = this.tabs.find(
      (t): t is ToolTab =>
        t.kind === 'tool' && t.connection === connection && t.tool === tool && t.schema === schema
    )
    if (found) return this.select(found.key)
    this.add(Object.assign(new ToolTab(), { connection, tool, schema }))
  }

  newQuery(connection = this.tab?.connection ?? this.profiles[0]?.id, sql = '', name = '') {
    if (!connection) return void (this.dialog = { kind: 'connection' })
    const tab = new QueryTab()
    Object.assign(tab, { connection, sql, name })
    const added = this.add(tab) as QueryTab
    this.focus = { target: 'editor', at: Date.now() }
    if (!this.libraries[connection]) void this.loadLibrary(connection)
    return added
  }
  openEntry(connection: string, entry: Pick<Entry, 'id' | 'title' | 'sql'>) {
    if (!entry.title) return this.openConnection(connection, entry.sql)
    const open = this.tabs.find((t) => t.kind === 'query' && t.saved?.key === entry.id)
    if (open) return this.select(open.key)
    const tab = this.newQuery(connection, entry.sql, entry.title)
    if (tab) tab.saved = { key: entry.id, sql: entry.sql }
  }

  /* ----- Queries ----- */

  async cancel(tab: Tab) {
    const session = this.session(tab.connection)
    if (tab.kind !== 'query' || !tab.running || !session?.can.cancelQueries || tab.cancelling) return
    tab.cancelling = true
    try {
      await session.ask('kill-tab-query', { tabUid: tab.key })
    } catch (error) {
      tab.cancelling = false
      if (!dismissed(error)) app.error(error)
    }
  }
  async release(tab: QueryTab, session: Session) {
    try {
      if (tab.transaction) await session.ask('rollback-tab', { tabUid: tab.key })
    } finally {
      await session.ask('destroy-connection-to-commit', { tabUid: tab.key })
    }
  }
  async settle(tab: QueryTab, commit: boolean) {
    if (tab.running || tab.settling) return
    tab.settling = true
    try {
      const session = this.session(tab.connection)!
      await session.ask(commit ? 'commit-tab' : 'rollback-tab', { tabUid: tab.key })
      tab.transaction = false
      if (tab.scriptTransaction) {
        tab.manual = false
        tab.scriptTransaction = false
      }
      app.toast(commit ? 'Committed changes' : 'Rolled back changes')
      void session.read().catch((error) => app.error(error))
      for (const t of this.tabs)
        if (t.kind === 'table' && t.connection === tab.connection && t.loaded && !t.pending)
          void this.load(t)
    } catch (error) {
      if (!dismissed(error)) app.error(error)
    } finally {
      tab.settling = false
    }
  }

  async switchMode(tab: QueryTab) {
    if (tab.running || tab.settling || tab.transaction) return
    if (!tab.manual) {
      tab.manual = true
      return
    }
    tab.settling = true
    try {
      const session = this.session(tab.connection)
      if (session?.state === 'open') {
        if (await session.ask<boolean>('is-tab-in-transaction', { tabUid: tab.key })) {
          tab.transaction = true
          return
        }
        await this.release(tab, session)
      }
      tab.manual = false
    } catch (e) {
      if (!dismissed(e)) app.error(e)
    } finally {
      tab.settling = false
    }
  }

  async run(tab: QueryTab, options: { all?: boolean; explain?: boolean; analyze?: boolean } = {}) {
    if (tab.running || tab.settling || !tab.sql.trim()) return
    if (tab.dirtyRows) return app.toast('Save or discard the row changes first.')
    const {
      connection,
      sql,
      selection: { from, to }
    } = tab
    const session = this.session(connection)!
    const all = script(sql, session.client)
    const at =
      all.find((s) => from >= s.from && from <= s.to) ?? all.findLast((s) => s.to <= from) ?? all[0]
    const picked = sql.slice(from, to)
    const list = options.all
      ? all
      : picked.trim()
        ? script(picked, session.client, from)
        : at
          ? [at]
          : []
    if (!list.length) return
    if (options.explain && list.length !== 1) return app.toast('Select one statement to explain.')
    const source = options.all ? sql : picked.trim() ? picked : list[0].sql
    const params = $state.snapshot(tab.params)
    const { query, names } = bindSql(source, session.client, params)
    const missing = names.find((name) => !Object.hasOwn(params, name) || !params[name]?.length)
    if (missing) {
      this.focus = { target: 'param', name: missing, at: Date.now() }
      return
    }
    if (!(await this.unlock(connection)) || tab.running || tab.connection !== connection) return
    const schema = tab.schema || this.defaultSchema(session)
    tab.schema = schema
    const args = { query, schema, tabUid: tab.key, autocommit: !tab.manual && !tab.transaction }
    tab.running = { since: Date.now(), step: 1, steps: list.length }
    const outcomes: Outcome[] = []
    const make = (index: number) => {
      const o = new Outcome(list[index] ?? list[0])
      o.schema = schema
      o.query = bindSql(o.sql, session.client, params).query
      outcomes.push(o)
      return o
    }
    try {
      if (options.explain) {
        const o = make(0)
        o.plan = await session.ask<QueryPlan>('explain-query', { ...args, analyze: options.analyze })
        if (!args.autocommit)
          tab.transaction = await session
            .ask<boolean>('is-tab-in-transaction', { tabUid: tab.key })
            .catch(() => true)
      } else {
        const answer = await session.ask<Answer>('raw-query', {
          ...args,
          maxRows: tab.limit,
          historySql: source
        })
        if (args.autocommit && answer.openTransaction) {
          tab.scriptTransaction = true
          tab.manual = true
        }
        tab.transaction =
          answer.openTransaction ||
          (!args.autocommit &&
            (await session
              .ask<boolean>('is-tab-in-transaction', { tabUid: tab.key })
              .catch(() => true)))
        if (tab.scriptTransaction && !tab.transaction) {
          tab.scriptTransaction = false
          tab.manual = false
        }
        for (const [i, data] of (answer.script?.results ?? answer.results).entries()) {
          const o = make(i)
          const { fields, names, columns, rows } = unpack(data)
          o.columns = columns
          o.result = {
            columns: names,
            types: columns.map((c) => c.type),
            rows,
            affected: data.report?.affectedRows ?? 0,
            truncated: !!data.truncated,
            elapsed: data.duration,
            total: rows.length
          }
          const table = fields[0]?.orgTable || fields[0]?.table
          const owner = fields[0]?.schema || schema
          if (
            table &&
            !tab.transaction &&
            !this.profile(connection)?.readonly &&
            fields.every((f) => (f.orgTable || f.table) === table && (f.schema || schema) === owner) &&
            new Set(fields.map((f) => f.orgName || f.name)).size === fields.length
          ) {
            if (session.can.indexes) {
              const indexes = await session
                .ask<TableIndexRow[]>('get-table-indexes', { schema: owner, table })
                .catch(() => [])
              const primary = groupTableIndexes(indexes).find((index) =>
                index.type.startsWith('PRIMARY')
              )
              if (
                !primary ||
                !primary.fields.every((n) => fields.some((f) => (f.orgName || f.name) === n))
              )
                continue
              columns.forEach(
                (column, index) =>
                  (column.primary = primary.fields.includes(
                    fields[index].orgName || fields[index].name
                  ))
              )
            }
            if (!columns.some((c) => c.primary)) continue
            const grid = new TableTab()
            Object.assign(grid, {
              connection,
              table,
              schema: owner,
              names,
              columns,
              fields,
              rows,
              loaded: true,
              queryResult: true,
              info: metadata(owner, table, columns, false)
            })
            grid.afterSave = () => {
              o.grid = null
              o.result = null
              o.saved = true
            }
            o.grid = grid
          }
        }
        if (answer.error) {
          const o = make((answer.script?.statementIndex ?? outcomes.length + 1) - 1)
          if (tab.cancelling) o.cancelled = true
          else {
            const range = answer.script?.errorRange
            const near =
              /(?:no such (?:table|column): |near "|Table with name |column ")([\w$]+)/i.exec(
                answer.error
              )?.[1]
            const position = range
              ? range.from + 1
              : near
                ? o.sql.toLowerCase().indexOf(near.toLowerCase()) + 1
                : undefined
            o.problem = locate(
              answer.error,
              o.statement,
              session.schema(schema)?.tables?.map((t) => t.name) ?? [],
              { position }
            )
          }
        }
        void this.loadLibrary(connection)
        if (!tab.transaction && list.some((s) => changes(s.sql))) {
          void session.read().catch((e) => app.error(e))
          for (const t of this.tabs)
            if (t.kind === 'table' && t.connection === connection && t.loaded && !t.pending)
              void this.load(t)
        }
      }
    } catch (error) {
      if (dismissed(error)) return
      const o = outcomes.at(-1) ?? make(0)
      o.problem = { message: text(error) }
    } finally {
      tab.running = null
      tab.cancelling = false
    }
    tab.outcomes = outcomes
    tab.shown = Math.max(0, outcomes.length - 1)
  }

  async save(
    tab: QueryTab,
    fields: { title: string; folder: string; tags: string[]; favorite: boolean }
  ) {
    const key = await call<string>('databases', 'save', {
      id: tab.connection,
      sql: tab.sql,
      ...fields,
      ...(tab.saved ? { key: tab.saved.key } : {})
    })
    tab.saved = { key, sql: tab.sql }
    tab.name = fields.title
    await this.loadLibrary(tab.connection)
  }
  /** Saves over the query this tab came from, or asks for a name first. */
  async store(tab: QueryTab) {
    const entry = this.libraries[tab.connection]?.find((e) => e.id === tab.saved?.key)
    if (!tab.sql.trim()) return
    if (!tab.saved || !entry?.title) return void (this.dialog = { kind: 'save', tab })
    try {
      await this.save(tab, {
        title: entry.title,
        folder: entry.folder ?? '',
        tags: entry.tags ?? [],
        favorite: !!entry.favorite
      })
      app.toast('Saved ' + entry.title, 'success')
    } catch (error) {
      app.error(error)
    }
  }
  async star(connection: string, entry: Entry) {
    try {
      const { title, sql, folder, tags, favorite } = entry
      await call('databases', 'save', {
        id: connection,
        key: entry.id,
        title,
        sql,
        folder,
        tags,
        favorite: !favorite
      })
      await this.loadLibrary(connection)
    } catch (error) {
      app.error(error)
    }
  }
  async forget(connection: string, entry: Entry) {
    try {
      if ((await call('databases', 'forget', { id: connection, key: entry.id })) === false) return
      for (const tab of this.tabs)
        if (tab.kind === 'query' && tab.saved?.key === entry.id) tab.saved = null
      await this.loadLibrary(connection)
      if (this.query) void this.lookup(this.query)
      if (!entry.title) return
      const { title, sql, folder, tags, favorite } = entry
      app.toast('Removed ' + title, 'info', {
        label: 'Undo',
        run: () =>
          void call('databases', 'save', { id: connection, title, sql, folder, tags, favorite }).then(
            () => this.loadLibrary(connection),
            (error) => app.error(error)
          )
      })
    } catch (error) {
      app.error(error)
    }
  }
  async clearHistory(connection: string) {
    try {
      await call('databases', 'clearHistory', { id: connection })
      await this.loadLibrary(connection)
    } catch (error) {
      app.error(error)
    }
  }

  /* ----- Tables ----- */

  info(tab: TableTab) {
    return tab.info
  }
  source(tab: TableTab) {
    const session = this.session(tab.connection)!
    const where = tab.custom
      ? tab.raw.trim()
        ? [tab.raw.trim().replace(/^where\s+/i, '')]
        : []
      : conditions(tab.filters, tab.fields, session.engine, session.client)
    return {
      type: 'table' as const,
      schema: tab.schema,
      table: tab.table,
      where,
      sortParams: tab.sort ? { field: tab.sort.column, dir: tab.sort.desc ? 'DESC' : 'ASC' } : undefined
    }
  }
  async load(tab: TableTab) {
    if (tab.queryResult || tab.applying || !(await this.unlock(tab.connection))) return
    const ticket = ++tab.ticket
    tab.loading = 'first'
    tab.since = Date.now()
    const session = this.session(tab.connection)!
    try {
      tab.schema ||= this.defaultSchema(session)
      await session.open(tab.schema)
      const object = session.schema(tab.schema)?.tables?.find((t) => t.name === tab.table)
      const view = /view/i.test(object?.type ?? '')
      const fields = await session.columns(tab.schema, tab.table)
      if (ticket !== tab.ticket) return
      if (!tab.fields.length) tab.fields = fields
      const source = this.source(tab)
      if (tab.custom && script('SELECT 1 WHERE ' + tab.raw, session.client).length > 1)
        throw Error('Enter a single WHERE condition.')
      const data = await session.ask<Data>('get-table-data', {
        ...source,
        limit: tab.size,
        page: tab.page
      })
      if (ticket !== tab.ticket) return
      const result = unpack(data)
      if (tab.pending && tab.names.length && tab.names.some((name, i) => result.names[i] !== name))
        throw Error('The columns changed. Discard pending changes before refreshing.')
      result.fields.forEach((field, i) => {
        const meta = fields.find((f) => f.name === field.name)
        result.columns[i].enumValues ??= meta?.enumValues
        result.columns[i].generated ||= !!meta?.generated || meta?.isSystemValue
      })
      Object.assign(tab, result)
      tab.info = metadata(tab.schema, tab.table, result.columns, view)
      tab.elapsed = data.duration
      tab.error = ''
      tab.loaded = true
      tab.selected = new Set()
      tab.more = tab.rows.length === tab.size
      tab.total = null
      void session
        .ask<TableCount>('get-table-count', { ...source, isView: view, tabUid: tab.key })
        .then(
          ({ count }) => {
            if (ticket === tab.ticket) {
              tab.total = count
              tab.more = tab.page * tab.size < count
            }
          },
          () => {}
        )
    } catch (error) {
      if (ticket === tab.ticket && !dismissed(error)) tab.error = text(error)
    } finally {
      if (ticket === tab.ticket) tab.loading = null
    }
  }
  async loadDdl(tab: TableTab) {
    if (tab.ddl !== null) return
    tab.ddlError = ''
    try {
      tab.ddl = await this.session(tab.connection)!.ask<string>('get-table-ddl', {
        table: tab.table,
        schema: tab.schema
      })
    } catch (error) {
      if (!dismissed(error)) tab.ddlError = text(error)
    }
  }

  /** The primary key of a loaded row, or null when it cannot be addressed safely. */
  keyOf(tab: TableTab, row: Row): Record<string, Scalar> | null {
    const table = this.info(tab)
    const keys = table?.kind === 'table' ? table.columns.filter((c) => c.primary) : []
    if (!keys.length) return null
    const key: Record<string, Scalar> = Object.create(null)
    for (const column of keys) {
      const value = row[tab.names.indexOf(column.name)]
      if (value === undefined || value === null) return null
      key[column.name] = value
    }
    return key
  }
  /** Pending changes belong to one database, and stay fixed while they are being saved. */
  #stage(tab: TableTab) {
    if (tab.applying) {
      app.toast('Wait until the changes are saved.', 'error')
      return false
    }
    if (!tab.pending) tab.endpoint = this.profile(tab.connection)?.endpoint ?? ''
    return true
  }
  change(tab: TableTab, row: Row, column: number, value: Scalar) {
    if (tab.columns[column]?.generated || !this.#stage(tab)) return
    const insert = tab.inserts.find((i) => i.row === row)
    if (insert) {
      insert.row[column] = value
      tab.inserts = [...tab.inserts]
      delete tab.failures[insert.id]
      return
    }
    const key = this.keyOf(tab, row)
    if (!key) return
    const id = rowId(key)
    const name = tab.names[column]
    const edit = tab.edits[id]
    if (value === row[column]) {
      if (!edit) return
      delete edit.values[name]
      delete edit.before[name]
      if (!Object.keys(edit.values).length) delete tab.edits[id]
    } else if (edit) {
      edit.values[name] = value
      edit.before[name] = row[column]
    } else tab.edits[id] = { key, values: { [name]: value }, before: { [name]: row[column] } }
    delete tab.failures[id]
  }
  insert(tab: TableTab, from?: Row) {
    if (!this.#stage(tab)) return
    const table = this.info(tab)
    const row = tab.names.map((name, i) => {
      const column = table?.columns.find((c) => c.name === name)
      return from && !column?.primary && !tab.columns[i].generated ? from[i] : undefined
    })
    tab.inserts = [{ id: 'new-' + id(), row }, ...tab.inserts]
    return row as Row
  }
  /** Marks rows for deletion, or takes the mark away when all of them have it. */
  erase(tab: TableTab, rows: Row[]) {
    if (!this.#stage(tab)) return
    const chosen = new Set(rows)
    const added = new Set(tab.inserts.map((i) => i.row as Row))
    tab.inserts = tab.inserts.filter((i) => !chosen.has(i.row as Row))
    const saved = rows.filter((row) => !added.has(row))
    const keys = saved.map((row) => this.keyOf(tab, row)).filter((key) => key !== null)
    const undo = keys.length > 0 && keys.every((key) => tab.deletes[rowId(key)])
    for (const key of keys) {
      const id = rowId(key)
      if (undo) delete tab.deletes[id]
      else tab.deletes[id] = { key }
      delete tab.failures[id]
    }
  }
  revert(tab: TableTab, id: string) {
    delete tab.edits[id]
    delete tab.deletes[id]
    delete tab.failures[id]
    tab.inserts = tab.inserts.filter((i) => i.id !== id)
  }
  discard(tab: TableTab) {
    if (tab.applying) return
    tab.edits = {}
    tab.deletes = {}
    tab.failures = {}
    tab.inserts = []
  }
  updates(tab: TableTab) {
    const actual = (name: string) => tab.fields[tab.names.indexOf(name)]?.orgName || name
    const keys = tab.columns.filter((c) => c.primary)
    const primary = keys.length === 1 ? actual(keys[0].name) : undefined
    const rows = Object.entries(tab.edits)
      .filter(([id]) => !tab.deletes[id])
      .map(([, e]) => ({
        orgRow: Object.fromEntries(
          Object.entries({ ...e.key, ...e.before }).map(([n, v]) => [actual(n), v])
        ),
        cells: Object.entries(e.values).map(([n, content]) => ({
          field: actual(n),
          type:
            tab.columns[tab.names.indexOf(n)].kind === 'binary'
              ? 'BLOB'
              : tab.columns[tab.names.indexOf(n)].type.toUpperCase(),
          content
        }))
      }))
    return { schema: tab.schema, table: tab.table, primary, rows }
  }
  async apply(tab: TableTab) {
    if (tab.applying || !tab.pending || !(await this.unlock(tab.connection))) return false
    const session = this.session(tab.connection)!
    if (tab.endpoint && tab.endpoint !== this.profile(tab.connection)?.endpoint) {
      app.toast('The connection changed. Discard the changes and reload.', 'error')
      return false
    }
    tab.applying = true
    tab.failures = {}
    const { schema, table, primary, rows } = this.updates(tab)
    const actual = (i: number) => tab.fields[i]?.orgName || tab.names[i]
    let current = ''
    try {
      const deletes = Object.entries(tab.deletes)
      if (deletes.length) {
        current = deletes[0][0]
        await session.ask('delete-table-rows', {
          schema,
          table,
          primary,
          rows: deletes.map(([, d]) =>
            Object.fromEntries(
              Object.entries(d.key).map(([name, v]) => [actual(tab.names.indexOf(name)), v])
            )
          )
        })
        for (const [id] of deletes) this.revert(tab, id)
      }
      if (rows.length) {
        current = Object.keys(tab.edits)[0]
        await session.ask('update-table-rows', { schema, table, primary, rows })
        tab.edits = {}
      }
      for (const insert of tab.inserts.toReversed()) {
        current = insert.id
        const fields = Object.fromEntries(
          tab.columns.map((c, i) => [actual(i), c.kind === 'binary' ? 'BLOB' : c.type.toUpperCase()])
        )
        const row = Object.fromEntries(
          insert.row.flatMap((value, i) =>
            value === undefined ? [] : [[actual(i), { group: 'manual', value }]]
          )
        )
        await session.ask('insert-table-fake-rows', {
          schema,
          table,
          fields,
          row,
          repeat: 1,
          locale: 'en'
        })
        this.revert(tab, current)
      }
      app.toast('Saved changes to ' + table, 'success')
      return true
    } catch (error) {
      if (!dismissed(error)) tab.failures[current] = text(error)
      return false
    } finally {
      tab.applying = false
      if (tab.queryResult) {
        if (!tab.pending) tab.afterSave?.()
      } else await this.load(tab)
    }
  }

  /* ----- Shared ----- */

  tableLabel(tab: TableTab) {
    const profile = this.profile(tab.connection)
    return profile ? tableName({ name: tab.table, schema: tab.schema }, profile.engine) : tab.table
  }
  async copy(value: string, label = 'Copied') {
    try {
      await navigator.clipboard.writeText(value)
      app.toast(label)
    } catch {
      app.toast('The clipboard is not available.', 'error')
    }
  }
  async ask(...snippets: Snippet[]) {
    await attachToChat(...snippets)
  }
}

export const databases = new Databases()
