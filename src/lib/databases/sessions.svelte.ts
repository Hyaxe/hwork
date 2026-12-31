import { call, listen } from '$lib/api'
import type {
  ClientCode,
  FunctionInfos,
  RoutineInfos,
  SchemaInfos,
  ServerVersion,
  TableField,
  TableInfos
} from 'common/interfaces/antares'
import type { Customizations } from 'common/interfaces/customizations'
import type { TaskInfo } from 'common/interfaces/tasks'
import { detectClient, resolveCustomizations } from 'common/customizations/resolve'
import { decode, engine } from './engine'
import type { Engine } from './types'

export type { ClientCode, FunctionInfos, RoutineInfos, SchemaInfos, TableField, TableInfos, TaskInfo }
export type LogRow = { level: 'query' | 'error'; text: string; time: number }

const clients: Partial<Record<Engine, ClientCode>> = { postgres: 'pg', mariadb: 'maria' }
/** The name the engine sources use for a hwork engine. */
export const clientOf = (value: Engine) => clients[value] ?? (value as ClientCode)
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** An open connection: what the server is, what it can do and the objects read so far. */
export class Session {
  readonly id: string
  readonly engine: Engine
  state = $state<'closed' | 'connecting' | 'open'>('closed')
  error = $state('')
  /** Attached files or extensions that could not be opened. */
  notes = $state.raw<string[]>([])
  version = $state.raw<ServerVersion | null>(null)
  schemas = $state.raw<SchemaInfos[]>([])
  /** Schemas whose objects are loaded. The others only have a name. */
  loaded = $state.raw<Set<string>>(new Set())
  loading = $state.raw<Set<string>>(new Set())
  log = $state.raw<LogRow[]>([])
  /** Changes when the structure was read again, for views that keep a copy. */
  revision = $state(0)

  client = $derived.by<ClientCode>(() => detectClient(clientOf(this.engine), this.version ?? undefined))
  /** What this server supports. Decides which menus, fields and tools appear. */
  can = $derived.by<Customizations>(() =>
    resolveCustomizations(this.client, this.version?.featuresVersion ?? this.version?.number)
  )

  #connecting: Promise<void> | null = null
  #columns = new Map<string, Promise<TableField[]>>()
  #reads = new Map<string, Promise<void>>()

  constructor(id: string, engine: Engine) {
    this.id = id
    this.engine = engine
  }

  /** Opens the session. hwork asks for the password when it is not remembered. */
  connect(): Promise<void> {
    if (this.state === 'open') return Promise.resolve()
    return (this.#connecting ??= this.#connect().finally(() => (this.#connecting = null)))
  }
  async #connect() {
    this.state = 'connecting'
    this.error = ''
    try {
      const value = decode(await call('databases', 'connect', { id: this.id }))
      this.version = value.version
      this.notes = value.notes
      this.loaded = new Set()
      this.schemas = value.structure
      this.#columns.clear()
      this.state = 'open'
      this.revision++
    } catch (error) {
      this.state = 'closed'
      this.error = message(error)
      throw error
    }
  }
  async disconnect() {
    await call('databases', 'disconnect', { id: this.id })
    this.reset()
  }
  reset(error = '') {
    this.state = 'closed'
    this.error = error
    this.schemas = []
    this.loaded = new Set()
    this.#columns.clear()
  }

  async ask<T = any>(channel: string, args: unknown = {}): Promise<T> {
    await this.connect()
    return engine<T>(this.id, channel, args)
  }

  schema(name: string) {
    return this.schemas.find((row) => row.name === name)
  }
  /** Reads the objects of a schema once. */
  open(name: string): Promise<void> {
    if (this.loaded.has(name)) return Promise.resolve()
    return this.read([name])
  }
  /** Reads schemas again. With no names, everything that is loaded. */
  read(names: string[] = [...this.loaded]): Promise<void> {
    const key = [...names].sort().join('\n')
    const running = this.#reads.get(key)
    if (running) return running
    const work = this.#read(names).finally(() => {
      this.#reads.delete(key)
      this.loading = new Set([...this.loading].filter((name) => !names.includes(name)))
    })
    this.#reads.set(key, work)
    return work
  }
  async #read(names: string[]) {
    this.loading = new Set([...this.loading, ...names])
    const fresh = await this.ask<SchemaInfos[]>('get-structure', { schemas: new Set(names) })
    const known = new Map(this.schemas.map((row) => [row.name, row]))
    // The answer lists every schema, but only the requested ones carry their objects.
    this.schemas = fresh.map((row) =>
      names.includes(row.name) || !this.loaded.has(row.name) ? row : (known.get(row.name) ?? row)
    )
    const present = new Set(fresh.map((row) => row.name))
    this.loaded = new Set([...this.loaded, ...names].filter((name) => present.has(name)))
    this.#columns.clear()
    this.revision++
  }

  /** Columns of a table or view, remembered until the structure is read again. */
  columns(schema: string, table: string): Promise<TableField[]> {
    const key = schema + '\n' + table
    let found = this.#columns.get(key)
    if (!found) {
      found = this.ask<TableField[]>('get-table-columns', { schema, table })
      this.#columns.set(key, found)
      found.catch(() => this.#columns.delete(key))
    }
    return found
  }
  async readLog() {
    this.log = await call<LogRow[]>('databases', 'log', { id: this.id })
  }
}

/** Every session and the background tasks (exports, imports and copies) of all of them. */
class Sessions {
  #all = new Map<string, Session>()
  tasks = $state.raw<TaskInfo[]>([])
  /** Connections whose log is on screen. */
  watched = new Set<string>()
  #listening = false

  get(id: string, engine: Engine): Session {
    this.#listen()
    let found = this.#all.get(id)
    if (!found || found.engine !== engine) this.#all.set(id, (found = new Session(id, engine)))
    return found
  }
  forget(id: string) {
    this.#all.delete(id)
  }
  #listen() {
    if (this.#listening) return
    this.#listening = true
    listen((frame) => {
      const session = this.#all.get(frame.id)
      if (frame.event === 'database-session' && frame.state === 'closed' && session?.state === 'open')
        session.reset(frame.error ?? '')
      if (frame.event === 'database-log' && session && this.watched.has(frame.id))
        void session.readLog()
      if (frame.event === 'database-task') {
        const task = decode(frame.task) as TaskInfo
        this.tasks = this.tasks.some((row) => row.id === task.id)
          ? this.tasks.map((row) => (row.id === task.id ? task : row))
          : [...this.tasks, task]
      }
      if (frame.event === 'database-task-removed')
        this.tasks = this.tasks.filter((row) => row.id !== frame.id)
    })
  }
}
export const sessions = new Sessions()
