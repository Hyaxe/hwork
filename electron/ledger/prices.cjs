const fs = require('node:fs')
const path = require('node:path')

/** A request bills every token at the dearest tier whose prompt size it passes. */
const bands = [100000, 128000, 200000, 256000, 272000]
const band = (prompt) => bands.findLastIndex((limit) => prompt > limit) + 1
const kinds = ['input', 'output', 'cacheRead', 'cacheWrite']

let listed
/** Read on first use: the list is only needed once somebody opens Usage. */
function table() {
  try {
    listed ??= JSON.parse(fs.readFileSync(path.join(__dirname, 'prices.json'), 'utf8'))
  } catch {
    listed = { date: '', models: {} }
  }
  return listed
}

const found = new Map()
/** "anthropic/claude-opus-4.8[1m]" and "claude-opus-4-8" are the same model. */
function listedPrice(model) {
  if (found.has(model)) return found.get(model)
  const { models } = table()
  const id = model.trim().toLowerCase().split('/').at(-1).split('[')[0]
  const names = [id, id.replace(/-\d{8}$/, ''), id.replace(/(\d)\.(\d)/g, '$1-$2')]
  const name = names.find((key) => Object.hasOwn(models, key))
  const price = name ? models[name] : null
  found.set(model, price)
  return price
}
/** The saved price of a person is one flat rate. It leaves out tiers and speeds. */
const flat = (price) => ({
  rate: [price.input, price.output, price.cacheRead, price.cacheWrite, price.cacheWrite]
})
function ratesAt(price, speed, at) {
  const tier = price.tiers?.find((row) => at >= row.band)
  if (speed === 'standard') return tier?.rate ?? price.rate
  return tier?.[speed] ?? price[speed] ?? tier?.rate ?? price.rate
}
function split(cell, rate) {
  const long = Math.min(cell.write1h ?? 0, cell.cacheWrite)
  return {
    input: (cell.input * rate[0]) / 1e6,
    output: (cell.output * rate[1]) / 1e6,
    cacheRead: (cell.cacheRead * rate[2]) / 1e6,
    cacheWrite: ((cell.cacheWrite - long) * rate[3] + long * rate[4]) / 1e6
  }
}
const sum = (costs) => kinds.reduce((total, kind) => total + costs[kind], 0)

/**
 * What a group of requests cost. A price the person saved wins, then the cost the CLI reported, then the
 * bundled list. A reported cost has no split of its own, so it is shared out in the listed proportions.
 */
function priceOf(cell, custom) {
  const reported = custom ? null : cell.cost
  const price = custom ? flat(custom) : listedPrice(cell.model)
  if (!price || cell.input === null)
    return reported === null
      ? null
      : { cost: reported, reported: true, costs: null, premium: 0, saved: 0 }
  const speed = cell.speed ?? 'standard'
  const rate = ratesAt(price, speed, cell.band ?? 0)
  const costs = split(cell, rate)
  const total = sum(costs)
  if (reported !== null && total <= 0)
    return { cost: reported, reported: true, costs: null, premium: 0, saved: 0 }
  const scale = reported === null ? 1 : reported / total
  const plain =
    speed === 'standard' ? total : sum(split(cell, ratesAt(price, 'standard', cell.band ?? 0)))
  return {
    cost: reported ?? total,
    reported: reported !== null,
    costs: Object.fromEntries(kinds.map((kind) => [kind, costs[kind] * scale])),
    premium: (total - plain) * scale,
    saved: (cell.cacheRead * Math.max(0, rate[0] - rate[2])) / 1e6
  }
}

module.exports = { bands, band, kinds, table, listedPrice, priceOf }
