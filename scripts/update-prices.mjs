/**
 * Rebuilds electron/ledger/prices.json from LiteLLM's public price list (MIT). Run it by hand before a
 * release: node scripts/update-prices.mjs [downloaded.json]. hwork itself never downloads prices.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { bands } from '../electron/ledger/prices.cjs'

const source =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json'
const makers = [
  'anthropic',
  'openai',
  'gemini',
  'xai',
  'deepseek',
  'mistral',
  'moonshot',
  'zai',
  'minimax'
]
const [file] = process.argv.slice(2)
const list = file ? JSON.parse(readFileSync(file, 'utf8')) : await (await fetch(source)).json()
const number = (value) => (Number.isFinite(value) ? value : null)
const round = (value) => Number((value * 1e6).toPrecision(8))

/** [input, output, cache read, cache write, one-hour cache write] in USD per token. */
function rates(entry, suffix, base, outputFallback) {
  const input = number(entry['input_cost_per_token' + suffix])
  const output = number(entry['output_cost_per_token' + suffix]) ?? outputFallback ?? null
  if (input === null || output === null) return null
  const cache = (name, at, fallback) =>
    number(entry[name + suffix]) ?? (base?.[0] ? (base[at] / base[0]) * input : fallback)
  const write = cache('cache_creation_input_token_cost', 3, input)
  return [
    input,
    output,
    cache('cache_read_input_token_cost', 2, input),
    write,
    cache('cache_creation_input_token_cost_above_1hr', 4, write)
  ]
}
function speeds(entry, standard, suffix = '') {
  const multiple = number(entry.provider_specific_entry?.fast)
  const fast =
    multiple > 0
      ? standard.map((value) => value * multiple)
      : rates(entry, suffix + '_priority', standard)
  const ultrafast = rates(entry, suffix + '_ultrafast', standard)
  return {
    rate: standard.map(round),
    ...(fast && { fast: fast.map(round) }),
    ...(ultrafast && { ultrafast: ultrafast.map(round) })
  }
}
const table = {}
for (const [name, entry] of Object.entries(list)) {
  if (!makers.includes(entry?.litellm_provider)) continue
  if (!['chat', 'responses', undefined].includes(entry.mode)) continue
  const standard = rates(entry, '')
  if (!standard || !standard[0]) continue
  const tiers = bands.flatMap((limit, index) => {
    const suffix = '_above_' + limit / 1000 + 'k_tokens'
    if (!Object.keys(entry).some((key) => key.startsWith('input_cost_per_token' + suffix))) return []
    const tier = rates(entry, suffix, standard, standard[1]) ?? standard
    return [{ band: index + 1, ...speeds(entry, tier, suffix) }]
  })
  const id = name.toLowerCase().split('/').at(-1)
  if (table[id] && name.includes('/')) continue
  table[id] = { ...speeds(entry, standard), ...(tiers.length && { tiers: tiers.reverse() }) }
}
const date = new Date().toISOString().slice(0, 10)
const rows = Object.entries(table)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([id, value]) => '    ' + JSON.stringify(id) + ': ' + JSON.stringify(value))
writeFileSync(
  new URL('../electron/ledger/prices.json', import.meta.url),
  `{\n  "source": "LiteLLM, MIT License, Copyright (c) 2023 Berri AI",\n  "date": "${date}",\n  "models": {\n${rows.join(',\n')}\n  }\n}\n`
)
console.log(rows.length + ' models, ' + date)
