import { call } from '$lib/api'
import type { app } from '$lib/app/app.svelte'
import type { Grant, Item, Request, Resource, Settings, Thread, Turn } from '$lib/app/types'

/**
 * One open thread and everything a composer does with it. Threads shows one and Servers another,
 * side by side. The type import keeps this file free of a cycle: the app store extends this class.
 */
export abstract class Chat {
  selected = $state('')
  thread = $state<Thread | null>(null)
  loadingThread = $state(false)
  grants = $state<Grant[]>([])
  /** Text another screen wants in the composer. */
  insertion = $state<{ text: string; at: number } | null>(null)
  /** Set to scroll the open thread to its end. */
  latest = $state(0)
  /** The text field of this chat, while it is on screen. */
  input: HTMLTextAreaElement | undefined

  current = $derived(this.home().rows.find((row) => row.id === this.selected))
  provider = $derived(this.home().providers.find((p) => p.index === this.thread?.settings?.provider))
  running = $derived(this.thread?.history.findLast((turn) => !turn.task && !turn.finished))

  #threadTimer: ReturnType<typeof setTimeout> | undefined
  #loadTicket = 0

  /** The store with the thread list, the providers and the messages to the user. */
  abstract home(): typeof app
  /** Whether keys and menus are meant for this chat. */
  abstract get active(): boolean
  abstract open(id: string, focus?: boolean): Promise<void>
  abstract create(folder?: string): Promise<void>

  focus() {
    this.input?.focus()
  }
  async insert(text: string) {
    this.insertion = { text, at: Date.now() }
  }

  async loadGrants() {
    const thread = this.selected
    const grants = await call('grants', 'list', { thread }).catch(() => [])
    if (thread === this.selected) this.grants = grants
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
      const row = this.home().rows.find((r) => r.id === id)
      if (row) row.unread = 0
    } catch (error) {
      this.home().error(error)
    } finally {
      if (ticket === this.#loadTicket) this.loadingThread = false
    }
  }

  /** Applies what the runtime pushed, when it is about the open thread. */
  update(frame: any) {
    switch (frame.event) {
      case 'item':
        return this.#item(frame.thread, frame.turn, frame.item)
      case 'delta':
        return this.#delta(frame.thread, frame.turn, frame.item, frame.text)
      case 'turn':
        return this.#turn(frame.thread, frame.turn)
      case 'request':
        if (
          this.thread?.id === frame.request.thread &&
          !this.thread!.requests.some((r) => r.id === frame.request.id)
        )
          this.thread!.requests.push(frame.request)
        return
      case 'request-closed':
        if (this.thread?.id === frame.thread)
          this.thread!.requests = this.thread!.requests.filter((r) => r.id !== frame.id)
        return
      case 'thread':
        if (frame.id === this.selected) this.#queueThread()
        return
      case 'grants':
        return void this.loadGrants()
      case 'connected':
        void this.loadGrants()
        return void this.reload()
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
    if (this.thread?.id !== thread) return
    const turn = this.#find(thread, value.id)
    if (turn) Object.assign(turn, { ...value, items: value.items ?? turn.items })
    else this.thread!.history.push({ ...value, items: value.items ?? [] })
  }
  #queueThread() {
    clearTimeout(this.#threadTimer)
    this.#threadTimer = setTimeout(() => void this.reload(), 80)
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
      this.home().error(error)
      return false
    }
  }

  async respond(
    request: Request,
    option: string,
    answers?: Record<string, string[]>,
    learn: { reasons?: Record<string, string>; skip?: boolean } = {}
  ) {
    await this.act('respond', { id: request.thread, request: request.id, option, answers, ...learn })
  }

  /** Runs a thread action and reports a failure as a toast. */
  async act(action: string, payload: Record<string, unknown> = {}, id = this.selected) {
    try {
      const value = await call('workspace', action, { id, ...payload })
      this.home().queueList()
      return value
    } catch (error) {
      this.home().error(error)
    }
  }

  async setGrant(resource: Pick<Resource, 'kind' | 'id'>, level: 'read' | 'write' | null, hours = 1) {
    try {
      const target = { thread: this.selected, kind: resource.kind, resource: resource.id }
      if (level)
        await call('grants', 'set', { ...target, level, expires: Date.now() + hours * 3600000 })
      else await call('grants', 'revoke', target)
      await this.loadGrants()
      // The clock ticks slowly, and a fresh hour should not read as more than one.
      this.home().now = Date.now()
    } catch (error) {
      this.home().error(error)
    }
  }
}
