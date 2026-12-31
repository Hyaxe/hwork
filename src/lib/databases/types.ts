export type Engine = 'sqlite' | 'duckdb' | 'postgres' | 'mysql' | 'mariadb' | 'mssql' | 'firebird'
export type Environment = 'none' | 'production' | 'staging' | 'dev'
export type Scalar = string | number | boolean | null | bigint | Date | Uint8Array
export type Row = Scalar[]

export type Profile = {
  /** Changes when the connection points to another database. */
  endpoint?: string
  id: string
  name: string
  engine: Engine
  environment: Environment
  folder: string
  history: boolean
  agentRead: boolean
  unlocked: boolean
  session: string | null
  file?: string
  scratch?: boolean
  host?: string
  port?: number
  user?: string
  database?: string
  serverId?: string | null
  /** Whether the engine session is open. */
  state?: 'closed' | 'connecting' | 'open'
  readonly?: boolean
  singleConnection?: boolean
  schema?: string
  tableSize?: boolean
  ssl?: boolean
  untrusted?: boolean
  ca?: string
  cert?: string
  key?: string
  ciphers?: string
  /** SQL Server only: sql, ntlm, entra-default or entra-service-principal. */
  authType?: string
  domain?: string
  tenantId?: string
  /** The secret Windows keeps is a whole PostgreSQL connection string. */
  connString?: boolean
  attached?: { name: string; file: string }[]
  extensions?: string[]
}

export type Result = {
  columns: string[]
  types: string[]
  rows: Row[]
  affected: number
  truncated: boolean
  elapsed: number
  total: number
}

export type Column = {
  name: string
  type: string
  primary: boolean
  nullable?: boolean
  default?: string | null
}
export type ForeignKey = { column: string; table: string; to: string; schema?: string }
export type Table = {
  name: string
  schema: string
  kind: 'table' | 'view'
  columns: Column[]
  indexes: { name: string; columns: string[]; unique: boolean }[]
  foreignKeys: ForeignKey[]
  rows: number | null
}

/** A saved query has a title. A history entry does not. */
export type Entry = {
  id: string
  title: string | null
  sql: string
  time: number
  folder: string
  tags: string[]
  favorite: boolean
}

export type Hit = {
  id: string
  kind: 'connection' | 'saved' | 'history' | 'table' | 'column'
  title: string
  sql?: string
  key?: string
  table?: string
  schema?: string
  column?: string
}

export type Kind = 'text' | 'number' | 'date' | 'json' | 'boolean' | 'binary'
export type GridColumn = {
  name: string
  type: string
  kind: Kind
  primary?: boolean
  foreign?: ForeignKey
  /** Covered by an index that is not the primary key. */
  indexed?: 'unique' | 'plain'
  enumValues?: string
  generated?: boolean
}
export type Sort = { column: number; desc: boolean } | null

export type Operator =
  | 'equals'
  | 'not'
  | 'contains'
  | 'starts'
  | 'greater'
  | 'atleast'
  | 'less'
  | 'atmost'
  | 'null'
  | 'notnull'
export type Filter = { column: string; operator: Operator; value: string }

/** Engines that open a file on this computer. */
export const isFile = (engine: Engine) => engine === 'sqlite' || engine === 'duckdb'

export const engines: Record<Engine, { label: string; port: number; user: string; database: string }> =
  {
    postgres: { label: 'PostgreSQL', port: 5432, user: 'postgres', database: 'postgres' },
    mysql: { label: 'MySQL', port: 3306, user: 'root', database: '' },
    mariadb: { label: 'MariaDB', port: 3306, user: 'root', database: '' },
    firebird: { label: 'Firebird', port: 3050, user: 'SYSDBA', database: '' },
    duckdb: { label: 'DuckDB', port: 0, user: '', database: '' },
    mssql: { label: 'SQL Server', port: 1433, user: 'sa', database: 'master' },
    sqlite: { label: 'SQLite', port: 0, user: '', database: '' }
  }
