import { providerNames } from '$lib/app/format'
import type { Limit } from '$lib/app/types'

export type Kind = 'input' | 'output' | 'cacheRead' | 'cacheWrite'
export type Stats = Record<Kind, number> & {
  tokens: number
  turns: number
  failed: number
  threads: number
  cost: number
  estimated: number
  unpriced: number
  unpricedTokens: number
  priced: number
  measured: number
  cacheSavings: number
  costs: Record<Kind | 'other', number>
  speeds: { fast: number; ultrafast: number; premium: number }
}
export type Rates = Record<Kind, number>
export type Price = Rates & { provider: number; model: string }
export type Alias = { provider: number; model: string; target: string }
type Share = { tokens: number; cost: number; turns: number }
export type Slot = Stats & { date?: string; at?: number; by: Record<number, Share> }
export type Model = Stats & { provider: number; model: string }
export type Reading = { reading: boolean; done: number; total: number; failed: number }
export type Report = {
  from: number
  to: number
  total: Stats
  previous: Stats
  days: Slot[]
  hours: Slot[]
  prices: Price[]
  aliases: Alias[]
  pricesDate: string
  reading: Reading | null
  providers: (Stats & { provider: number })[]
  models: Model[]
  projects: (Stats & { folder: string })[]
  threads: (Stats & { id: string; title: string; folder: string })[]
}
export type Metric = 'tokens' | 'cost'

/** Colours of H3 Code. A provider keeps its colour in every chart, bar and list. */
const palette: Record<string, string> = {
  codex: 'var(--foreground)',
  claude: '#d97757',
  opencode: '#5b9bbd',
  cursor: '#8b8b8b',
  grok: 'color-mix(in oklab, var(--foreground) 62%, var(--background))',
  fx: '#c9a227',
  antigravity: '#8c7bd1',
  kiro: '#b07cf2',
  pi: '#4d9f8a',
  muse: '#0866ff',
  copilot: '#6f9bf0',
  devin: '#3fb6a8',
  droid: '#e0a458',
  kimi: '#5f7fd9',
  omp: '#c0668f'
}
export const colorOf = (provider: number) =>
  palette[providerNames[provider]?.toLowerCase()] ?? '#7f8ea3'

const kinds: { key: Kind | 'other'; label: string; color: string }[] = [
  { key: 'input', label: 'Input', color: 'oklch(0.68 0.13 250)' },
  { key: 'cacheRead', label: 'Cache read', color: 'oklch(0.72 0.11 175)' },
  { key: 'cacheWrite', label: 'Cache write', color: 'oklch(0.78 0.13 85)' },
  { key: 'output', label: 'Output', color: 'oklch(0.66 0.15 305)' },
  { key: 'other', label: 'Not split', color: 'var(--faint)' }
]
export type Segment = { label: string; value: number; color: string }
export const tokenSegments = (stats: Stats): Segment[] =>
  kinds.map(({ key, label, color }) => ({
    label,
    color,
    value:
      key === 'other'
        ? stats.tokens - stats.input - stats.output - stats.cacheRead - stats.cacheWrite
        : stats[key]
  }))
export const costSegments = (stats: Stats): Segment[] =>
  kinds.map(({ key, label, color }) => ({ label, color, value: stats.costs[key] }))
export const speedSegments = ({ cost, speeds }: Stats): Segment[] => [
  { label: 'Standard', value: cost - speeds.fast - speeds.ultrafast, color: 'var(--muted-foreground)' },
  { label: 'Fast', value: speeds.fast, color: 'oklch(0.78 0.13 85)' },
  { label: 'Ultrafast', value: speeds.ultrafast, color: 'oklch(0.66 0.17 30)' }
]

export const usd = (value: number) =>
  value > 0 && value < 0.005
    ? '<$0.01'
    : '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const plain = (value: number) => Math.round(value).toLocaleString('en-US')
/** Three figures at most: 1.24M, 18.6M, 640M. */
export function tokens(value: number) {
  if (Math.abs(value) < 1000) return plain(value)
  let scaled = value
  let unit = -1
  while (Math.abs(scaled) >= 999.5 && unit < 3) {
    scaled /= 1000
    unit++
  }
  const digits = scaled >= 99.95 ? 0 : scaled >= 9.995 ? 1 : 2
  return Number(scaled.toFixed(digits)) + 'KMBT'[unit]
}
export const amount = (value: number, metric: Metric) =>
  metric === 'cost' ? usd(value) : tokens(value)
/** Round labels for an axis: no cents once they would all be zero. */
export const tickLabel = (value: number, metric: Metric) =>
  metric === 'tokens'
    ? tokens(value)
    : value >= 1000
      ? '$' + tokens(value)
      : '$' + Number(value.toFixed(2))
export const percent = (share: number) => {
  const value = share * 100
  if (value > 0 && value < 0.1) return '<0.1%'
  return (value < 10 ? Number(value.toFixed(1)) : Math.round(value)) + '%'
}
export const count = (value: number, one: string) => plain(value) + ' ' + one + (value === 1 ? '' : 's')

/** Codex counts what each limit allows, so what is left is what matters. */
export const left = (limit: Limit) => Math.round(100 - Math.max(0, Math.min(100, limit.used)))
/** How much of the window is still ahead, in percent. Even spending would leave the same share. */
export function evenPace(limit: Limit, now: number) {
  if (!limit.reset || !limit.minutes) return null
  const share = (limit.reset - now) / (limit.minutes * 60000)
  return Math.round(Math.max(0, Math.min(1, share)) * 100)
}
/** Where the present rate leads: `spare` percent at the reset, or `out` milliseconds until nothing is left. */
export function forecast(limit: Limit, now: number): { spare: number } | { out: number } | null {
  if (!limit.reset || !limit.minutes || limit.used <= 0) return null
  const window = limit.minutes * 60000
  const passed = now - (limit.reset - window)
  // The first minutes of a window say little about the rest of it.
  if (passed < window * 0.05 || passed > window) return null
  const whole = (limit.used / passed) * window
  if (whole <= 100) return { spare: Math.round(100 - whole) }
  return { out: Math.max(0, ((100 - limit.used) / limit.used) * passed) }
}

export type Point = {
  key: string
  label: string
  tick: string
  total: number
  parts: Record<number, number>
}
const day = (date: string) => new Date(date + 'T12:00:00')
const show = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-US', options)
export function slotLabel(slot: Slot) {
  if (slot.at === undefined)
    return show(day(slot.date!), { weekday: 'short', month: 'short', day: 'numeric' })
  const at = new Date(slot.at)
  return (at.toDateString() === new Date().toDateString() ? 'Today' : 'Yesterday') + ', ' + hourOf(at)
}
const hourOf = (at: Date) => String(at.getHours()).padStart(2, '0') + ':00'

/** One point per hour or day, or per month once the period is longer than half a year. */
export function points(report: Report, metric: Metric): Point[] {
  const slots = report.hours.length ? report.hours : filled(report.days)
  const monthly = slots.length > 186
  const out = new Map<string, Point>()
  for (const slot of slots) {
    const key = slot.at !== undefined ? String(slot.at) : monthly ? slot.date!.slice(0, 7) : slot.date!
    if (!out.has(key)) {
      const date = slot.at !== undefined ? new Date(slot.at) : day(monthly ? key + '-01' : key)
      out.set(key, {
        key,
        label: monthly ? show(date, { month: 'long', year: 'numeric' }) : slotLabel(slot),
        tick:
          slot.at !== undefined
            ? hourOf(date)
            : show(
                date,
                monthly ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' }
              ),
        total: 0,
        parts: {}
      })
    }
    const point = out.get(key)!
    for (const [provider, share] of Object.entries(slot.by)) {
      point.parts[+provider] = (point.parts[+provider] ?? 0) + share[metric]
      point.total += share[metric]
    }
  }
  return [...out.values()]
}
/** "All time" only lists days with activity. The chart needs the quiet ones too. */
function filled(days: Slot[]): Pick<Slot, 'date' | 'at' | 'by'>[] & Slot[] {
  if (days.length < 2) return days
  const known = new Map(days.map((slot) => [slot.date, slot]))
  const out: Slot[] = []
  const end = days.at(-1)!.date!
  for (const at = day(days[0].date!); ; at.setDate(at.getDate() + 1)) {
    const date = [at.getFullYear(), at.getMonth() + 1, at.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-')
    if (date > end) return out
    out.push(known.get(date) ?? ({ date, by: {} } as Slot))
  }
}

/** Round steps that reach the peak: 1, 2 or 5 times a power of ten. */
export function scale(peak: number) {
  if (peak <= 0) return { max: 1, ticks: [0] }
  const raw = peak / 4
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= raw * 0.9999)!
  const max = Math.ceil(peak / step - 1e-9) * step
  return { max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) }
}
