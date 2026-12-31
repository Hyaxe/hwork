export type Environment = 'none' | 'production' | 'staging' | 'dev'
export type Auth = 'agent' | 'key' | 'password'
export type Forward = { id: string; target: string; remotePort: number; localPort: number }
export type Server = {
  id: string
  name: string
  host: string
  port: number
  username: string
  auth: Auth
  keyPath?: string | null
  jumpId: string | null
  folder: string
  tags: string[]
  environment: Environment
  fingerprint: string | null
  connected: boolean
  sessionId: string | null
  /** `chat` is the thread that types in it. */
  terminals: { id: string; chat?: string }[]
  tunnels: Forward[]
  forwards: Forward[]
}
export type Draft = Pick<
  Server,
  | 'name'
  | 'host'
  | 'port'
  | 'username'
  | 'auth'
  | 'keyPath'
  | 'jumpId'
  | 'folder'
  | 'tags'
  | 'environment'
> & { id?: string }
export type Entry = {
  name: string
  folder: boolean
  size: number
  modified?: number
  mode?: number
  symlink: boolean
}

export type Usage = { used: number; total: number }
export type Stats = {
  supported: true
  host: string
  cores: number | null
  /** Percent in use. Null, like the rates, until there are two samples to compare. */
  cpu: number | null
  history: number[]
  load: number[]
  memory: Usage
  swap: Usage | null
  /** `up` and `down` are bytes per second, the others are bytes since the server started. */
  network: { up: number | null; down: number | null; sent: number; received: number }
  uptime: number
  users: { name: string; count: number }[]
  disks: (Usage & { mount: string; percent: number })[]
}

export type Leaf = { shell: string }
export type Split = {
  id: string
  direction: 'right' | 'down'
  ratio: number
  first: Layout
  second: Layout
}
export type Layout = Leaf | Split
export type TerminalTab = { id: string; kind: 'terminal'; layout: Layout; focus: string }
export type FileTab = { id: string; kind: 'file'; server: string; path: string }
export type Tab = TerminalTab | FileTab

export type Problem = { title: string; text: string; fix?: 'edit' | 'forget' | 'trust' }
