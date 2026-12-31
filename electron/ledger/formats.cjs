/**
 * Reads token counters out of the session files that the Codex and Claude CLIs keep on this computer.
 * Prompts, replies and tool output are never returned. Adapted from H3 Code's claudeUsage.ts and
 * codexUsage.ts (MIT, see H3-LICENSE.txt).
 */
const count = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
const text = (value) => (typeof value === 'string' ? value : '')
const object = (value) => (typeof value === 'object' && value !== null ? value : null)
function time(value) {
  const at = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isNaN(at) ? null : at
}
function parse(line) {
  try {
    return object(JSON.parse(line))
  } catch {
    return null
  }
}

function claudeTokens(usage) {
  return {
    input: count(usage.input_tokens),
    output: count(usage.output_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite: count(usage.cache_creation_input_tokens),
    write1h: count(object(usage.cache_creation)?.ephemeral_1h_input_tokens),
    reasoning: 0
  }
}
/**
 * One reply is written once per content block, and again in resumed and forked sessions, always under
 * the same key. The reader keeps the highest count of each kind.
 */
function claude(line) {
  const record = parse(line)
  const message = object(record?.message)
  const usage = object(message?.usage)
  const at = time(record?.timestamp)
  const model = text(message?.model)
  if (record?.type !== 'assistant' || !usage || at === null || !model || model === '<synthetic>')
    return []
  const session = text(record.sessionId)
  const id = text(message.id) + ':' + text(record.requestId)
  const key = 'claude:' + (id === ':' ? session + ':' + (text(record.uuid) || at) : id)
  const shared = {
    at,
    session,
    folder: text(record.cwd),
    speed: usage.speed === 'fast' ? 'fast' : 'standard'
  }
  const cost = Number.isFinite(record.costUSD) && record.costUSD >= 0 ? record.costUSD : null
  const rows = [{ ...shared, key, model, cost, ...claudeTokens(usage) }]
  // A second model that advised the first one is billed at its own price.
  const iterations = Array.isArray(usage.iterations) ? usage.iterations : []
  for (const [index, step] of iterations.entries()) {
    const advisor = text(step?.model)
    if (step?.type !== 'advisor_message' || !advisor || advisor === '<synthetic>') continue
    rows.push({
      ...shared,
      key: key + ':advisor:' + index,
      model: advisor,
      cost: null,
      ...claudeTokens(step)
    })
  }
  return rows
}

const fields = [
  'input_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
  'total_tokens'
]
const combine = (change) => Object.fromEntries(fields.map((key) => [key, change(key)]))
const same = (a, b) => fields.every((key) => a[key] === b[key])

function codexTokens(value) {
  const raw = object(value)
  if (!raw || typeof raw.input_tokens !== 'number' || typeof raw.output_tokens !== 'number') return null
  const usage = combine((key) => raw[key] ?? 0)
  usage.total_tokens = raw.total_tokens ?? usage.input_tokens + usage.output_tokens
  const valid =
    fields.every((key) => Number.isSafeInteger(usage[key]) && usage[key] >= 0) &&
    usage.cached_input_tokens + usage.cache_write_input_tokens <= usage.input_tokens &&
    usage.reasoning_output_tokens <= usage.output_tokens &&
    usage.total_tokens >= usage.input_tokens + usage.output_tokens
  return valid ? usage : null
}
const advance = (total, last) => codexTokens(combine((key) => (total?.[key] ?? 0) + last[key]))

const codexState = () => ({
  model: '',
  speed: 'standard',
  session: '',
  folder: '',
  identified: false,
  signature: '',
  total: null,
  totalAt: null,
  start: '',
  pending: [],
  ledger: false,
  copying: false,
  copiedAt: 0
})
const tier = (value) =>
  value === 'priority' || value === 'fast' ? 'fast' : value === 'ultrafast' ? value : 'standard'

/** A fork starts with its parent's history, written in one burst. Real work comes seconds later. */
function copied(state, at) {
  if (!state.copying) return false
  if (at - state.copiedAt < 1000) {
    state.copiedAt = at
    return true
  }
  state.copying = false
  state.signature = ''
  return false
}
function rebase(state, total, at) {
  state.total = total
  state.totalAt = Math.max(state.totalAt ?? at, at)
  state.pending = []
  if (total.input_tokens + total.output_tokens === 0) state.start = ''
}
/** Requests that no snapshot reported, when together they explain the whole gap between two of them. */
function bridge(previous, total, last, pending) {
  if (!previous || !pending.length) return null
  const gap = (key) => pending.reduce((sum, request) => sum + request.usage[key], 0)
  if (fields.some((key) => total[key] - previous[key] !== gap(key))) return null
  const final = pending.at(-1)
  const rest = codexTokens(combine((key) => final.usage[key] - last[key]))
  if (!rest) return null
  return [...pending.slice(0, -1), { ...final, usage: rest }].filter(
    ({ usage }) => usage.input_tokens + usage.output_tokens > 0
  )
}
const request = (state, at, usage) => ({
  at,
  usage,
  model: state.model,
  speed: state.speed,
  folder: state.folder
})
function codexRow(state, { at, usage, model, speed, folder }, response) {
  const mark = response || at + ':' + fields.map((key) => usage[key]).join()
  return {
    key: 'codex:' + state.session + ':' + mark,
    at,
    session: state.session,
    folder,
    model,
    speed,
    cost: null,
    input: usage.input_tokens - usage.cached_input_tokens - usage.cache_write_input_tokens,
    output: usage.output_tokens,
    cacheRead: usage.cached_input_tokens,
    cacheWrite: usage.cache_write_input_tokens,
    write1h: 0,
    reasoning: usage.reasoning_output_tokens
  }
}

/** Codex counters are cumulative and name no model, so what earlier lines said is carried along. */
function codex(line, state) {
  const record = parse(line)
  const payload = object(record?.payload)
  if (!payload) return []
  if (record.type === 'session_meta') {
    // Later ones belong to the sessions this one was forked from.
    if (state.identified) return []
    state.identified = true
    state.session = text(payload.id ?? payload.session_id)
    state.folder = text(payload.cwd)
    const at = time(record.timestamp)
    const parent = object(object(object(payload.source)?.subagent)?.thread_spawn)?.parent_thread_id
    if (at !== null && (text(payload.forked_from_id) || text(parent))) {
      state.copying = true
      state.copiedAt = at
    }
    return []
  }
  if (record.type === 'turn_context') {
    state.ledger = false
    state.model = text(payload.model) || state.model
    state.folder = text(payload.cwd) || state.folder
    return []
  }
  if (payload.type === 'thread_settings_applied') {
    const settings = object(payload.thread_settings)
    if (settings) state.speed = tier(settings.service_tier)
    return []
  }
  const at = time(record.timestamp)
  if (at === null || !state.model) return []

  if (record.type === 'token_usage_record') {
    const usage = codexTokens(payload.usage)
    if (!usage || copied(state, at)) return []
    const response = text(payload.response_id)
    if (!response) {
      state.ledger = false
      state.pending.push(request(state, at, usage))
      return []
    }
    const { pending } = state
    state.ledger = true
    for (const earlier of pending) state.total = advance(state.total, earlier.usage)
    state.total = advance(state.total, usage)
    state.totalAt = Math.max(state.totalAt ?? at, at)
    state.pending = []
    return [
      ...pending.map((earlier) => codexRow(state, earlier)),
      codexRow(state, request(state, at, usage), response)
    ]
  }

  const info = payload.type === 'token_count' && object(payload.info)
  if (!info) return []
  const last = codexTokens(info.last_token_usage)
  const cumulative = info.total_token_usage != null
  const total = cumulative ? codexTokens(info.total_token_usage) : null
  if (copied(state, at)) {
    const signature = last ? JSON.stringify(last) : ''
    if (total) rebase(state, total, at)
    else if (!cumulative && last && signature !== state.signature) {
      state.total = advance(state.total, last)
      state.totalAt = Math.max(state.totalAt ?? at, at)
    }
    state.signature = signature
    return []
  }
  // Requests with their own id are complete. Snapshots only move the baseline then.
  if (state.ledger) {
    if (total) rebase(state, total, at)
    return []
  }
  const { total: previous, totalAt: before, pending } = state
  if (total) rebase(state, total, at)
  if (!last || (cumulative && !total)) return []
  if (last.input_tokens + last.output_tokens === 0) {
    state.signature = ''
    return []
  }
  if (total && previous && same(total, previous)) return []
  if (last.total_tokens !== last.input_tokens + last.output_tokens) return []

  const signature = JSON.stringify(last)
  let missed = []
  if (total) {
    const restarted = same(total, last)
    const start = JSON.stringify([at, last])
    if (restarted && start === state.start) {
      state.total = previous
      state.totalAt = before
      return []
    }
    const lowered = !!previous && fields.some((key) => total[key] < previous[key])
    const rewound = lowered && before !== null && at > before
    const fits =
      !previous || rewound
        ? !!codexTokens(combine((key) => total[key] - last[key]))
        : fields.every((key) => total[key] - previous[key] === last[key])
    if (!restarted && !fits) {
      missed = bridge(previous, total, last, pending)
      if (!missed) {
        // An old snapshot written again is not a new baseline.
        const spent = total.input_tokens + total.output_tokens > 0
        if (before !== null && (at < before || (at === before && lowered && spent))) {
          state.total = previous
          state.pending = pending
        }
        return []
      }
    }
    if (restarted) state.start = start
  } else {
    if (signature === state.signature) return []
    const next = advance(previous, last)
    if (!next) return []
    state.total = next
    state.totalAt = Math.max(before ?? at, at)
  }
  state.signature = signature
  return [
    ...missed.map((earlier) => codexRow(state, earlier)),
    codexRow(state, request(state, at, last))
  ]
}

const gate = (...words) => {
  const marks = words.map((word) => Buffer.from('"' + word + '"'))
  return (line) => marks.some((mark) => line.includes(mark))
}
/** By provider index. `wanted` rejects most lines on their bytes, before any text is decoded. */
const formats = {
  0: {
    wanted: gate(
      'token_count',
      'token_usage_record',
      'turn_context',
      'thread_settings_applied',
      'session_meta'
    ),
    state: codexState,
    read: codex
  },
  1: { wanted: gate('usage'), state: () => null, read: claude }
}
module.exports = { formats }
