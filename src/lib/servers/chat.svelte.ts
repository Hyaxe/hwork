import { tick } from 'svelte'
import { call } from '$lib/api'
import { app } from '$lib/app/app.svelte'
import { Chat } from '$lib/chat/chat.svelte'
import { servers } from './state.svelte'

/** The chat beside a server's terminals. Its threads are ordinary ones, listed in Threads too. */
class ServerChat extends Chat {
  server = $state('')
  failure = $state('')
  /** Earlier chats about this server, newest first. */
  history = $derived(
    app.rows.filter(
      (row) => row.server === this.server && !row.archived && !row.owner && row.stage !== 'blank'
    )
  )
  grant = $derived(
    this.grants.find((g) => g.kind === 'servers' && g.resource === this.server && g.expires > app.now)
  )
  /** The terminal its commands go to. Without one, the first command opens it. */
  terminal = $derived(
    servers.find(this.server)?.terminals.find((t) => t.chat && t.chat === this.selected)?.id ?? ''
  )

  home() {
    return app
  }
  get active() {
    return app.area === 'servers' && servers.chatOpen && !!this.server
  }

  /** Shows the chat of a server: the one left open, the newest, or an empty one. */
  async follow(server: string) {
    if (server !== this.server) {
      this.server = server
      this.selected = ''
      this.thread = null
      this.grants = []
    }
    const usable = (id?: string) =>
      app.rows.some((r) => r.id === id && r.server === server && !r.archived)
    const id = [servers.chats[server], this.history[0]?.id].find(usable)
    if (!id) return this.create(undefined, false)
    if (id !== this.selected) await this.open(id, false)
  }
  leave() {
    this.server = this.selected = ''
    this.thread = null
    this.grants = []
  }

  async open(id: string, focus = true) {
    servers.chats[this.server] = id
    servers.remember()
    if (id !== this.selected) {
      this.selected = id
      this.thread = null
      this.grants = []
    }
    await Promise.all([this.reload(), this.loadGrants()])
    if (!focus) return
    await tick()
    this.focus()
  }

  async create(_folder?: string, focus = true) {
    const { server } = this
    this.failure = ''
    try {
      const blank = app.rows.find((r) => r.server === server && r.stage === 'blank' && !r.archived)
      const id = blank?.id ?? (await call<string>('workspace', 'new', { server }))
      if (!blank) await app.refresh()
      if (server === this.server) await this.open(id, focus)
    } catch (error) {
      if (server === this.server) this.failure = (error as Error).message
    }
  }

  /** Picks the terminal the commands go to. Empty means one of its own. */
  async use(terminalId: string) {
    try {
      await call('servers', 'bind', {
        id: this.server,
        thread: this.selected,
        terminalId: terminalId || null
      })
      await servers.refresh()
    } catch (error) {
      app.error(error)
    }
  }
}

export const serverChat = new ServerChat()
