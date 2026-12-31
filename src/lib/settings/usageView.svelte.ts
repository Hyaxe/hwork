import { call, listen } from '$lib/api'
import type { Metric, Reading, Report } from './usage'

export type View = 'limits' | Metric
export type Period = 1 | 7 | 30 | 90 | 0
export const views: { value: View; label: string }[] = [
  { value: 'limits', label: 'Limits' },
  { value: 'cost', label: 'Cost' },
  { value: 'tokens', label: 'Tokens' }
]
export const periods: { value: Period; label: string; name: string }[] = [
  { value: 1, label: '24h', name: 'Past 24 hours' },
  { value: 7, label: '7 days', name: 'Last 7 days' },
  { value: 30, label: '30 days', name: 'Last 30 days' },
  { value: 90, label: '90 days', name: 'Last 90 days' },
  { value: 0, label: 'All', name: 'All time' }
]
export type Choices = { view: View; days: Period; scope: 'all' | 'hwork'; hidden: number[] }
const defaults: Choices = { view: 'limits', days: 30, scope: 'all', hidden: [] }
const storageKey = 'hwork.usage.v1'

function read(): Choices {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}
    return {
      view: views.some((v) => v.value === saved.view) ? saved.view : defaults.view,
      days: periods.some((p) => p.value === saved.days) ? saved.days : defaults.days,
      scope: saved.scope === 'hwork' ? 'hwork' : 'all',
      hidden: Array.isArray(saved.hidden) ? saved.hidden.filter(Number.isInteger) : []
    }
  } catch {
    return { ...defaults }
  }
}

/** What the Usage screen shows. The choices are kept in this browser, the project filter is not. */
class UsageView {
  choices = $state<Choices>({ ...defaults })
  folder = $state('*')
  report = $state.raw<Report>()
  /** The choices the report was made with. They change together with the numbers. */
  shown = $state.raw({ days: defaults.days, scope: defaults.scope })
  reading = $state.raw<Reading | null>(null)
  loading = $state(false)
  error = $state('')
  /** The model whose details are open. */
  model = $state.raw<{ provider: number; model: string } | null>(null)
  pricing = $state.raw<{ provider?: number; model?: string } | null>(null)

  #ticket = 0
  #reloaded = 0

  /** Opens the screen on one view, also before it was ever shown. */
  show(view: View) {
    this.choices = read()
    this.choose({ view })
  }
  start() {
    this.choices = read()
    return listen((frame) => {
      if (frame.event !== 'usage') return
      this.reading = frame as unknown as Reading
      // New numbers show while a long first read goes on, but not at every file.
      if (frame.reading && Date.now() - this.#reloaded < 2500) return
      void this.load()
    })
  }
  choose(patch: Partial<Choices>) {
    Object.assign(this.choices, patch)
    try {
      localStorage.setItem(storageKey, JSON.stringify(this.choices))
    } catch {
      return
    }
  }
  filter() {
    const { days, scope, hidden } = this.choices
    return { days, scope, hidden: [...hidden], folder: this.folder === '*' ? undefined : this.folder }
  }
  async load() {
    const ticket = ++this.#ticket
    const filter = this.filter()
    this.#reloaded = Date.now()
    this.loading = true
    try {
      const report = await call<Report>('workspace', 'analytics', filter)
      if (ticket !== this.#ticket) return
      this.report = report
      this.reading = report.reading
      this.shown = { days: filter.days, scope: filter.scope }
      this.error = ''
    } catch (problem) {
      if (ticket === this.#ticket) this.error = (problem as Error).message
    } finally {
      if (ticket === this.#ticket) this.loading = false
    }
  }
  /** Looks for new session files. The answer comes as `usage` events. */
  async refresh(force = false) {
    if (this.choices.scope !== 'all') return force ? this.load() : undefined
    this.reading = await call<Reading | null>('workspace', 'analytics', {
      op: 'read',
      days: this.choices.days,
      force
    }).catch(() => null)
    if (force && !this.reading?.reading) await this.load()
  }
}
export const usage = new UsageView()
