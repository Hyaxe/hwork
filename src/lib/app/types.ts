export type Area = 'threads' | 'servers' | 'databases'
export type Access = 'plan' | 'ask' | 'edits' | 'full'
export type ItemStatus = 'running' | 'done' | 'failed' | 'declined'
export type ThreadStatus = 'idle' | 'working' | 'waiting' | 'failed'
export type ResourceRef = { kind: 'servers' | 'databases'; id: string; name: string }
export type FileChange = {
  path: string
  change: 'add' | 'update' | 'delete'
  diff: string
  added: number
  removed: number
}

type Base = { id: string; status: ItemStatus; started?: number; finished?: number }
export type Item = Base &
  (
    | { kind: 'text' | 'reasoning' | 'user'; text: string }
    | { kind: 'command'; command: string; cwd?: string; output?: string; exitCode?: number | null }
    | { kind: 'edit'; files: FileChange[] }
    | {
        kind: 'tool'
        server?: string
        name: string
        input?: unknown
        output?: unknown
        resource?: ResourceRef
      }
    | { kind: 'search'; query: string }
    | { kind: 'plan'; steps: { text: string; status: 'pending' | 'running' | 'done' }[] }
    /** `thread` is set for subagents hwork runs, and absent for the ones inside a provider. */
    | {
        kind: 'subagent'
        title: string
        text?: string
        thread?: string
        provider?: number
        model?: string
      }
    /** A decision taken in Learn mode. `marked` is what the model had recommended. */
    | { kind: 'choice'; question: string; answer: string; why: string; marked: string }
    | { kind: 'notice'; level: 'info' | 'warn' | 'error'; text: string }
  )
export type ItemOf<K extends Item['kind']> = Extract<Item, { kind: K }>

export type Turn = {
  id: string
  thread: string
  task: number
  provider: number
  prompt: string
  text: string
  step: string
  tokens: number
  error: string
  started: number
  finished: number | null
  model?: string
  effort?: string
  usage?: { input: number; output: number; cacheRead?: number }
  attachments?: { id: string; name: string; url?: string }[]
  items: Item[]
  /** Set when subagent reports started this turn instead of the user. */
  reports?: { thread: string; title: string; status: string }[]
  /** Set when hwork started this turn to finish one that closing it cut off. */
  resumed?: boolean
}

export type Request = {
  id: string
  thread: string
  turn: string
  kind: 'approval' | 'question'
  title: string
  detail?: string
  command?: string
  files?: FileChange[]
  resource?: ResourceRef
  options: { id: string; label: string; tone?: 'primary' | 'neutral' | 'danger' }[]
  /** Asked in Learn mode: the options have no favourite and the answer needs a reason. */
  learn?: boolean
  questions?: {
    id: string
    header?: string
    text: string
    multi?: boolean
    options: { label: string; detail?: string }[]
  }[]
}

export type Settings = { provider: number; model: string; effort: string; access: Access }
export type Queued = { id: string; prompt: string; attachments?: { id: string; name: string }[] }

/** A registered folder and how it looks. Everything but the folder is optional. */
export type Project = {
  folder: string
  name: string
  hue: number | null
  /** null follows the folder's own icon, '' always shows the initials. */
  picture: string | null
  icon: string | null
  missing: boolean
}
export type ThreadRow = {
  id: string
  folder: string
  title: string
  provider: number
  updated: number
  archived: number
  pinned?: number | null
  active: number
  status: ThreadStatus
  /** Set until the first message is sent. `blank` threads hold nothing and stay out of the list. */
  stage?: 'blank' | 'draft' | null
  settled?: number | boolean
  unread?: number | boolean
  preview?: string
  /** Thread this subagent works for. It has no row of its own in the list. */
  owner?: string | null
  /** Set on the tutor of a thread, which is not a subagent. */
  helper?: 'tutor' | null
  /** Server this thread was opened beside. */
  server?: string | null
  branch?: string | null
  model?: string | null
}

export type Thread = ThreadRow & {
  draft: string
  links: string[]
  history: Turn[]
  older?: boolean
  newer?: boolean
  settings: Settings
  queue: Queued[]
  requests: Request[]
  learn?: boolean
  /** The thread of its tutor, once it was opened. */
  tutor?: string | null
  context?: { used: number; size: number } | null
}

/** The questions before a commit in Learn mode. `ok`, `note` and `answer` come with the grades. */
export type Quiz = {
  id: string
  thread: string
  state: 'writing' | 'ready' | 'grading' | 'graded' | 'none' | 'skipped' | 'failed'
  error: string
  questions: {
    question: string
    file: string
    given: string
    ok?: boolean
    note?: string
    answer?: string
  }[]
}
/** Something to remember, shown again after some days. */
export type Card = {
  id: string
  thread: string
  question: string
  answer: string
  title: string | null
}

export type Limit = {
  provider: number
  label: string
  used: number
  reset?: number | null
  /** Length of the window. Unknown for spending caps. */
  minutes?: number
}
/** `resets` are saved resets that clear the limits when used. `expires` is when the first one ends. */
export type Account = { plan: string; resets: number; expires: number }
/** Whether a provider's limits can be shown: `off` is not installed or turned off, `none` reports none. */
export type LimitStatus = 'off' | 'none' | 'checking' | 'ready' | 'unavailable'
export type Model = { id: string; label: string; efforts: string[]; effort?: string }
export type Provider = {
  index: number
  name: string
  installed: boolean
  version?: string
  path?: string
  auth: 'ready' | 'signin' | 'unknown'
  models: Model[]
  /** Model the CLI uses when a thread has not chosen one. */
  default?: string
  error?: string
  command?: string
}
export type ProviderUpdate = {
  provider: number
  current: string
  latest: string | null
  behind: boolean
  /** Without it the person updates with `command` or the tool that installed the CLI. */
  canUpdate: boolean
  command?: string
  state: {
    phase: 'queued' | 'waiting' | 'installing' | 'done' | 'failed'
    active: boolean
    /** Replies that have to finish first. */
    replies?: number
    error?: string
  } | null
}
export type ProviderUpdates = { enabled: boolean; checking: boolean; rows: ProviderUpdate[] }
/** hwork itself. Only the installed app is `supported`. */
export type Release = {
  supported: boolean
  current: string
  latest: string | null
  phase: 'idle' | 'checking' | 'downloading' | 'ready' | 'waiting' | 'installing' | 'failed'
  percent: number
  replies: number
  error: string | null
}
export type Grant = {
  thread: string
  kind: 'servers' | 'databases'
  resource: string
  level: 'read' | 'write'
  expires: number
}
export type Resource = ResourceRef & {
  /** Only for servers. */
  protocol?: 'ssh' | 'sftp' | 'ftp' | 'rdp'
  environment: string
  detail: string
  connected?: boolean
  /** Folder and tags, which a search looks into. */
  labels?: string
}
