import { tick } from 'svelte'
import { call } from '$lib/api'
import { app } from '$lib/app/app.svelte'
import { Chat } from './chat.svelte'

/** What the tutor is asked to explain: a pending question, a missed quiz answer or a review card. */
export type Topic =
  { request: string; question: string } | { quiz: string; index: number } | { card: string }

/** The tutor of the open thread, in the side panel. It reads the project and changes nothing. */
class TutorChat extends Chat {
  home() {
    return app
  }
  /** Keys and menus always belong to the thread, which is on screen at the same time. */
  get active() {
    return false
  }
  async open(id: string, focus = true) {
    if (id !== this.selected) {
      this.selected = id
      this.thread = null
    }
    await this.reload()
    if (!focus) return
    await tick()
    this.focus()
  }
  async create() {
    await this.ask()
  }
  /** Opens the tutor of the thread, with something to explain or empty. */
  async ask(topic?: Topic) {
    const owner = app.selected
    try {
      const id = await call<string>('workspace', 'tutor', { id: owner, ...topic })
      if (owner !== app.selected) return
      if (app.thread) app.thread.tutor = id
      app.showPanel('tutor')
      await this.open(id)
    } catch (error) {
      app.error(error)
    }
  }
  leave() {
    this.selected = ''
    this.thread = null
  }
}
export const tutor = new TutorChat()
