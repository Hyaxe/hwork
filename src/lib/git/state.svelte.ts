import { SvelteSet, SvelteMap } from 'svelte/reactivity'
import { call } from '$lib/api'
import { app } from '$lib/app/app.svelte'

export type Change = {
  path: string
  oldPath?: string
  /** Porcelain codes. `.` means no change on that side, `?` untracked. */
  index: string
  work: string
  /** Identifies the version of the file on disk. */
  stamp?: string
  conflict?: boolean
  stagedAdded: number | null
  stagedRemoved: number | null
  added: number | null
  removed: number | null
}
export type Status = {
  repository: boolean
  branch: string
  head: string
  upstream: string
  ahead: number
  behind: number
  changes: Change[]
}
export type Endpoint = { kind: 'https' | 'ssh'; host: string; destination: string }
export type Remote = { name: string; fetch: Endpoint | null; push: Endpoint | null }
export type Profile = {
  id: string
  type: 'author' | 'account'
  label: string
  name?: string
  email?: string
  kind?: 'https' | 'ssh'
  host?: string
  login?: string
}
export type Worktree = {
  path: string
  branch: string
  head: string
  available: boolean
  current: boolean
  locked: boolean
  bare: boolean
  prunable: boolean
}
export type Commit = { short: string; author: string; age: string; subject: string; hash: string }
export type Transfer = 'fetch' | 'pull' | 'push'
/** One side of a file: what is staged, or what is not. */
export type Entry = {
  key: string
  path: string
  oldPath?: string
  staged: boolean
  conflict: boolean
  code: string
  stamp?: string
  added: number | null
  removed: number | null
}

export type Reviewed = Pick<Entry, 'path' | 'code' | 'stamp'>

const entry = (change: Change, staged: boolean): Entry => ({
  key: (staged ? 's:' : 'w:') + change.path,
  path: change.path,
  oldPath: staged ? change.oldPath : undefined,
  staged,
  conflict: !!change.conflict,
  code: staged ? change.index : change.work,
  stamp: change.stamp,
  added: staged ? change.stagedAdded : change.added,
  removed: staged ? change.stagedRemoved : change.removed
})

export class Repository {
  status = $state<Status>()
  error = $state('')
  remotes = $state<Remote[]>([])
  branches = $state<string[]>([])
  profiles = $state<Profile[]>([])
  choice = $state<{ author?: string; account?: string }>({})
  identity = $state<{ name: string; email: string }>({ name: '', email: '' })
  history = $state<Commit[]>()
  /** What is running, in words. Empty when idle. */
  busy = $state('')
  message = $state('')
  remoteName = $state('')

  tab = $state<'changes' | 'history'>('changes')
  open = new SvelteSet<string>()
  closedFolders = new SvelteSet<string>()
  diffs = new SvelteMap<string, { text: string; error?: string }>()

  conflicts = $derived(
    (this.status?.changes ?? []).filter((c) => c.conflict).map((c) => entry(c, false))
  )
  staged = $derived(
    (this.status?.changes ?? [])
      .filter((c) => !c.conflict && c.index !== '.' && c.index !== '?')
      .map((c) => entry(c, true))
  )
  unstaged = $derived(
    (this.status?.changes ?? [])
      .filter((c) => !c.conflict && c.work !== '.')
      .map((c) => entry(c, false))
  )
  count = $derived(this.status?.changes.length ?? 0)
  started = $derived(!!this.status?.head && this.status.head !== '(initial)')
  detached = $derived(this.status?.branch === '(detached)')
  remote = $derived(
    this.remotes.find((r) => r.name === this.remoteName) ??
      this.remotes.find((r) => r.name === 'origin') ??
      this.remotes[0]
  )
  author = $derived(this.profiles.find((p) => p.id === this.choice.author && p.type === 'author'))
  account = $derived(this.profiles.find((p) => p.id === this.choice.account && p.type === 'account'))
  /** Who a commit will name, from the chosen profile or from Git itself. */
  signer = $derived(
    this.author ? { name: this.author.name!, email: this.author.email! } : this.identity
  )

  #queue: Promise<unknown> = Promise.resolve()
  #refreshing: Promise<void> | undefined
  #timer: ReturnType<typeof setTimeout> | undefined

  constructor(readonly folder: string) {}

  /** The runtime runs one Git command per folder, so calls wait for each other here. */
  api<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
    const next = this.#queue.then(() => call<T>('git', action, { folder: this.folder, ...payload }))
    this.#queue = next.catch(() => {})
    return next
  }

  refresh = () => (this.#refreshing ??= this.#load().finally(() => (this.#refreshing = undefined)))
  /** Reads again after a change. A refresh that is already running may have read the state before it. */
  async #reload() {
    await this.#refreshing
    await this.refresh()
  }

  refreshSoon(delay = 400) {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => void this.refresh(), delay)
  }

  async #load() {
    try {
      const status = await this.api<Status>('status')
      this.status = status
      this.error = ''
      if (!status.repository) return
      const alive = new Set([...this.conflicts, ...this.staged, ...this.unstaged].map((e) => e.key))
      for (const key of this.diffs.keys())
        if (!alive.has(key) && !key.startsWith('c:')) this.diffs.delete(key)
      for (const key of this.open) if (!alive.has(key) && !key.startsWith('c:')) this.open.delete(key)
      for (const item of [...this.conflicts, ...this.staged, ...this.unstaged]) {
        if (this.open.has(item.key)) void this.loadDiff(item)
        else this.diffs.delete(item.key)
      }
      await this.loadRefs()
      if (this.tab === 'history') await this.loadHistory()
    } catch (error) {
      this.error = (error as Error).message
    }
  }

  async loadRefs() {
    const [refs, profiles, identity] = await Promise.all([
      this.api<{ branches: string[]; remotes: Remote[] }>('refs'),
      this.api<{ profiles: Profile[]; choice: Repository['choice'] }>('profiles'),
      this.api<Repository['identity']>('identity').catch(() => ({ name: '', email: '' }))
    ])
    this.branches = refs.branches
    this.remotes = refs.remotes
    this.profiles = profiles.profiles
    this.choice = profiles.choice
    this.identity = identity
  }

  async loadHistory() {
    const rows = await this.api<string[][]>('history')
    this.history = rows.map(([short, author, age, subject, hash]) => ({
      short,
      author,
      age,
      subject,
      hash
    }))
  }

  async loadDiff(item: Entry) {
    try {
      const text = await this.api<string>('diff', { path: item.path, staged: item.staged })
      if (this.diffs.get(item.key)?.text !== text) this.diffs.set(item.key, { text })
    } catch (error) {
      this.diffs.set(item.key, { text: '', error: (error as Error).message })
    }
  }

  /** The whole new text of a file, taken from a diff with full context. */
  async fullText(item: { path: string; staged?: boolean; commit?: string }) {
    const patch = item.commit
      ? await this.api<string>('commitDiff', { commit: item.commit, context: 100000 })
      : await this.api<string>('diff', { path: item.path, staged: !!item.staged, context: 100000 })
    const { parseDiff } = await import('./diff')
    const file = parseDiff(patch).find((f) => f.path === item.path)
    if (!file) throw new Error('The file changed. Refresh and try again.')
    return file.hunks
      .flatMap((h) => h.lines.filter((l) => l.kind !== 'removed').map((l) => l.text))
      .join('\n')
  }

  toggle(item: Entry) {
    if (this.open.has(item.key)) return void this.open.delete(item.key)
    this.open.add(item.key)
    void this.loadDiff(item)
  }

  /** Runs one change, then shows the result. Returns false when it failed or was cancelled. */
  async run(label: string, work: () => Promise<unknown>) {
    if (this.busy) return false
    this.busy = label
    try {
      return (await work()) !== false
    } catch (error) {
      app.error(error)
      return false
    } finally {
      this.busy = ''
      await this.#reload()
    }
  }

  stage = (paths: string[]) => this.run('Staging', () => this.api('stage', { paths }))
  unstage = (paths: string[]) => this.run('Unstaging', () => this.api('unstage', { paths }))
  discard = (paths: string[], expected?: Reviewed[]) =>
    this.run('Discarding', () => this.api('discard', { paths, expected }))
  /** What the user sees now, so the runtime can refuse files that changed before the answer. */
  reviewed = (paths: string[]): Reviewed[] =>
    this.unstaged
      .filter((e) => paths.includes(e.path))
      .map(({ path, code, stamp }) => ({ path, code, stamp }))
  hunk = (path: string, patch: string, target: 'stage' | 'unstage' | 'discard') =>
    this.run('Applying', () => this.api('applyHunk', { path, patch, target }))

  async commit(all: boolean) {
    const message = this.message.trim()
    const author = { id: this.choice.author ?? '', ...this.signer }
    return this.run('Committing', async () => {
      if (all) await this.api('stage', { paths: this.unstaged.map((e) => e.path) })
      await this.api('commit', { message, author })
      this.message = ''
      this.history = undefined
    })
  }

  endpoint = (kind: Transfer) => this.remote?.[kind === 'push' ? 'push' : 'fetch'] ?? null

  async transfer(kind: Transfer) {
    const endpoint = this.endpoint(kind)
    const { status, remote } = this
    if (!endpoint || !status || !remote) return false
    const label = { fetch: 'Fetching', pull: 'Pulling', push: 'Pushing' }[kind]
    const done = await this.run(label, () =>
      this.api(kind, {
        remote: remote.name,
        branch: status.branch,
        head: status.head,
        destination: endpoint.destination,
        kind: endpoint.kind,
        account: this.choice.account ?? '',
        ...(kind === 'push' ? { confirm: true, track: !status.upstream } : {})
      })
    )
    if (done)
      app.toast(
        { fetch: 'Fetched from ', pull: 'Pulled from ', push: 'Pushed to ' }[kind] + remote.name,
        'success'
      )
    return done
  }

  choose = (type: Profile['type'], id: string) =>
    this.run('Saving', () => this.api('choose', { type, id }))
}

const repositories = new Map<string, Repository>()
/** Kept per folder, so a commit message and open files survive a tab or thread change. */
export function repository(folder: string) {
  if (!repositories.has(folder)) repositories.set(folder, new Repository(folder))
  return repositories.get(folder)!
}

export const describeAccount = (profile?: Profile) =>
  profile
    ? profile.kind === 'ssh'
      ? 'SSH key on ' + profile.host
      : profile.login + ' on ' + profile.host
    : "Git's own sign-in"
