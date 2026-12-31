const path = require('node:path')
const { kinds, priceOf } = require('./prices.cjs')

const hour = 3600000
const periods = [0, 1, 7, 30, 90, 365]
const pad = (n) => String(n).padStart(2, '0')
const dateKey = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())

/** Whole local days, except one day, which is the last 24 clock hours. `before` starts the span to compare with. */
function span(days, now) {
  if (!days) return { from: 0, before: 0, to: now }
  if (days === 1) {
    const from = +new Date(now).setMinutes(0, 0, 0) - 23 * hour
    return { from, before: from - 24 * hour, to: now }
  }
  const today = new Date(now)
  const midnight = (offset) =>
    +new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset)
  return { from: midnight(1 - days), before: midnight(1 - 2 * days), to: now }
}

const bucket = (extra) => ({
  ...extra,
  tokens: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  reasoning: 0,
  turns: 0,
  failed: 0,
  completed: 0,
  agents: 0,
  durationMs: 0,
  cost: 0,
  estimated: 0,
  measured: 0,
  priced: 0,
  unpriced: 0,
  unpricedTokens: 0,
  cacheSavings: 0,
  costs: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, other: 0 },
  speeds: { fast: 0, ultrafast: 0, premium: 0 },
  dates: new Set(),
  ids: new Set()
})
function add(out, cell, date, price) {
  out.turns += cell.turns
  out.tokens += cell.tokens
  out.failed += cell.failed ?? 0
  out.completed += cell.completed ?? 0
  out.agents += cell.agents ?? 0
  out.durationMs += cell.durationMs ?? 0
  out.dates.add(date)
  if (cell.thread) out.ids.add(cell.thread)
  if (cell.input !== null) {
    out.measured += cell.turns
    for (const kind of kinds) out[kind] += cell[kind]
    out.reasoning += cell.reasoning
  }
  if (!price) {
    out.unpriced += cell.turns
    out.unpricedTokens += cell.tokens
    return
  }
  out.priced += cell.turns
  out.cost += price.cost
  out.cacheSavings += price.saved
  if (!price.reported) out.estimated += price.cost
  if (price.costs) for (const kind of kinds) out.costs[kind] += price.costs[kind]
  else out.costs.other += price.cost
  if (cell.speed === 'fast' || cell.speed === 'ultrafast') out.speeds[cell.speed] += price.cost
  out.speeds.premium += price.premium
}
const finish = ({ dates, ids, ...out }) => ({ ...out, activeDays: dates.size, threads: ids.size })

/** A session started in a subfolder counts for the project that holds it. */
function owner(projects) {
  const slash = (folder) => folder.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase()
  const known = projects
    .map((folder) => [slash(folder), folder])
    .sort((a, b) => b[0].length - a[0].length)
  const memo = new Map()
  return (folder) => {
    if (!folder) return ''
    if (!memo.has(folder)) {
      const place = slash(folder)
      const match = known.find(([root]) => place === root || place.startsWith(root + '/'))
      memo.set(folder, match?.[1] ?? path.normalize(folder))
    }
    return memo.get(folder)
  }
}

/** Adds up cells: groups of requests that share a time, model, folder, session and price. */
function createReport(query, prices, now) {
  const { days = 30, hidden = [], projects = [] } = query
  const { from, before } = span(days, now)
  const aliases = new Map(
    (query.aliases ?? []).map((row) => [row.provider + ':' + row.model, row.target])
  )
  const custom = new Map(prices.map((price) => [price.provider + ':' + price.model, price]))
  const folderOf = owner(projects)
  const total = bucket()
  const previous = bucket()
  const byDay = new Map()
  const byHour = new Map()
  const groups = { providers: new Map(), models: new Map(), projects: new Map(), threads: new Map() }
  const group = (map, key, extra) => {
    if (!map.has(key)) map.set(key, bucket(extra))
    return map.get(key)
  }
  const day = (date) => group(byDay, date, { date, by: {} })
  if (days === 1)
    for (let i = 0; i < 24; i++) byHour.set(from + i * hour, bucket({ at: from + i * hour, by: {} }))
  const start = new Date(from)
  if (days > 1)
    for (let i = 0; i < days; i++)
      day(dateKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)))

  function take(cell) {
    const { provider, thread } = cell
    const alias = aliases.get(provider + ':' + cell.model)
    if (alias) cell.model = alias
    const { model } = cell
    if (cell.at > now || cell.at < before || hidden.includes(provider)) return
    if (query.provider != null && provider !== query.provider) return
    if (query.model != null && model !== query.model) return
    if (query.thread != null && thread !== query.thread) return
    const folder = folderOf(cell.folder)
    if (query.folder != null && folder !== folderOf(query.folder)) return
    const date = dateKey(new Date(cell.at))
    const price = priceOf(cell, custom.get(provider + ':' + model))
    if (cell.at < from) return add(previous, cell, date, price)
    const slots = [day(date)]
    if (days === 1) slots.push(byHour.get(from + Math.floor((cell.at - from) / hour) * hour))
    for (const slot of slots) {
      const part = (slot.by[provider] ??= { tokens: 0, cost: 0, turns: 0 })
      part.tokens += cell.tokens
      part.turns += cell.turns
      part.cost += price?.cost ?? 0
    }
    for (const out of [
      total,
      ...slots,
      group(groups.providers, provider, { provider }),
      group(groups.models, provider + ':' + model, { model, provider }),
      group(groups.projects, folder, { folder }),
      ...(cell.title === undefined
        ? []
        : [group(groups.threads, thread, { id: thread, title: cell.title, folder })])
    ])
      add(out, cell, date, price)
  }
  const sorted = (map) =>
    [...map.values()].map(finish).sort((a, b) => b.tokens - a.tokens || b.turns - a.turns)
  return {
    take,
    done: () => ({
      from,
      to: now,
      total: finish(total),
      previous: finish(previous),
      days: [...byDay.values()].map(finish).sort((a, b) => a.date.localeCompare(b.date)),
      hours: [...byHour.values()].map(finish),
      ...Object.fromEntries(Object.entries(groups).map(([name, map]) => [name, sorted(map)]))
    })
  }
}
module.exports = { createReport, span, periods }
