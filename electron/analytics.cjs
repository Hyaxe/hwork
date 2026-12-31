const { validProvider, definitions } = require('./providers/registry.cjs')
const { listedPrice, table } = require('./ledger/prices.cjs')
const { createReport, periods, span } = require('./ledger/report.cjs')
const fields = ['input', 'output', 'cacheRead', 'cacheWrite']
const validCount = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1e12
const validUSD = (value) => Number.isFinite(value) && value >= 0 && value <= 1e7
const validModel = (value) => typeof value === 'string' && /^[\w./:+-]{1,120}$/.test(value)
const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 })

function split(index, u) {
  if (!u || typeof u !== 'object') return null
  const input = u.input_tokens ?? u.input
  const output = u.output_tokens ?? u.output
  const cacheRead = u.cached_input_tokens ?? u.cache_read_input_tokens ?? u.cache?.read ?? 0
  const cacheWrite = u.cache_creation_input_tokens ?? u.cache_write_input_tokens ?? u.cache?.write ?? 0
  const reasoning = u.reasoning_output_tokens ?? u.thinking_tokens ?? u.reasoning ?? 0
  if (![input, output, cacheRead, cacheWrite, reasoning].every(validCount)) return null
  const uncached = index === 0 ? input - cacheRead - cacheWrite : input
  if (uncached < 0) return null
  const generated = index === 2 ? output + reasoning : output
  return {
    input: uncached,
    output: generated,
    cacheRead,
    cacheWrite,
    reasoning: Math.min(generated, reasoning)
  }
}

function createMeter(index, requested) {
  let usage = emptyUsage(),
    measured = false,
    cost = null,
    model = '',
    missingCost = false
  const limits = new Map()
  function observe(event, raw) {
    if (index === 0 && event.rateLimits) {
      for (const row of require('./usage.cjs').windows(event))
        limits.set(row.label, { ...row, provider: index, updated: Date.now() })
    }
    if (index === 1 && event.type === 'rate_limit_event') {
      const info = event.rate_limit_info ?? event.rateLimitInfo
      const label = new Map([
        ['five_hour', '5h'],
        ['seven_day', 'Week'],
        ['seven_day_opus', 'Opus week'],
        ['seven_day_sonnet', 'Sonnet week']
      ]).get(info?.rateLimitType)
      if (
        label &&
        Number.isFinite(info.utilization) &&
        info.utilization >= 0 &&
        info.utilization <= 1 &&
        Number.isSafeInteger(info.resetsAt) &&
        info.resetsAt > 0 &&
        info.resetsAt <= 253402300799
      ) {
        limits.set(label, {
          provider: index,
          label,
          minutes: label === '5h' ? 300 : 10080,
          used: Math.round(info.utilization * 1000) / 10,
          reset: info.resetsAt * 1000,
          updated: Date.now()
        })
      }
    }
    const reported = event.model ?? event.message?.model ?? event.part?.modelID
    if (validModel(reported)) model = reported
    if (index === 1 && event.type === 'result' && event.modelUsage) {
      const keys = Object.keys(event.modelUsage).filter(validModel)
      if (keys.length === 1) model = keys[0]
      if (keys.length > 1) model = 'Multiple models'
    }
    if (index === 1 && event.type === 'result' && validUSD(event.total_cost_usd))
      cost = event.total_cost_usd
    if (index === 2 && event.type === 'step_finish') {
      if (!validUSD(event.part?.cost)) missingCost = true
      if (!missingCost) cost = (cost ?? 0) + event.part.cost
      else cost = null
    }
    const delta = split(index, raw)
    if (!delta) return
    measured = true
    if (index === 2 || definitions[index]?.driver === 'pi') {
      for (const key of Object.keys(delta)) usage[key] += delta[key]
    } else usage = delta
  }
  return {
    observe,
    total: () => fields.reduce((sum, key) => sum + usage[key], 0),
    snapshot: () => ({
      model: model || requested,
      usage: measured ? { ...usage } : null,
      cost,
      limits: [...limits.values()]
    })
  }
}

function check(value) {
  if (!value) throw new Error('Invalid usage filter or model price.')
}

/** `ledger` adds what the CLIs did outside hwork. Without it, only hwork's own runs are counted. */
function createAnalytics(db, now = Date.now, ledger = null) {
  db.exec(`CREATE TABLE IF NOT EXISTS usage_details(
 turn TEXT PRIMARY KEY, model TEXT NOT NULL,input INTEGER,output INTEGER,cacheRead INTEGER,cacheWrite INTEGER,reasoning INTEGER,cost REAL);
 CREATE TABLE IF NOT EXISTS usage_prices(
 provider INTEGER,model TEXT,input REAL,output REAL,cacheRead REAL,cacheWrite REAL, PRIMARY KEY(provider,model));
 CREATE INDEX IF NOT EXISTS usage_time ON turns(started);`)
  db.exec(
    'CREATE TABLE IF NOT EXISTS usage_aliases(provider INTEGER,model TEXT,target TEXT,PRIMARY KEY(provider,model))'
  )
  const save = db.prepare('INSERT OR REPLACE INTO usage_details VALUES(?,?,?,?,?,?,?,?)')
  db.exec('CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT)')
  const key = (row) => row.provider + ':' + row.label
  const saved = db.prepare("SELECT value FROM settings WHERE key='limits'").get()?.value
  /** The last known limits survive a restart, so the strip is never empty while the CLIs answer. */
  const windows = new Map(JSON.parse(saved || '[]').map((row) => [key(row), row]))
  function keepLimits() {
    db.prepare("INSERT OR REPLACE INTO settings VALUES('limits',?)").run(
      JSON.stringify([...windows.values()])
    )
  }
  const savedAccounts = db.prepare("SELECT value FROM settings WHERE key='accounts'").get()?.value
  const accounts = new Map(JSON.parse(savedAccounts || '[]'))
  function setLimits(index, rows, account) {
    if (account) accounts.set(index, account)
    else accounts.delete(index)
    db.prepare("INSERT OR REPLACE INTO settings VALUES('accounts',?)").run(
      JSON.stringify([...accounts])
    )
    for (const [id, row] of windows) if (row.provider === index) windows.delete(id)
    for (const row of rows) {
      const next = { ...row, provider: index, updated: Date.now() }
      windows.set(key(next), next)
    }
    keepLimits()
  }
  function activeLimits(time = Date.now()) {
    return [...windows.values()].filter((row) =>
      row.reset ? row.reset > time : time - row.updated < 3600000
    )
  }
  function record(id, requested, metrics) {
    const name = metrics?.model
    const model =
      validModel(name) || name === 'Multiple models'
        ? name
        : validModel(requested)
          ? requested
          : 'CLI default'
    const usage = metrics?.usage
    const amounts = usage ? [...fields, 'reasoning'].map((k) => usage[k]) : []
    const valid = amounts.length === 5 && amounts.every(validCount)
    save.run(
      id,
      model,
      ...(valid ? amounts : [null, null, null, null, null]),
      validUSD(metrics?.cost) ? metrics.cost : null
    )
    if (!metrics?.limits?.length) return
    for (const row of metrics.limits)
      if (row.updated >= (windows.get(key(row))?.updated ?? 0)) windows.set(key(row), row)
    keepLimits()
  }
  function setPrice({ op, price }) {
    check(validProvider(price?.provider) && (price.model === 'CLI default' || validModel(price.model)))
    if (op === 'deletePrice')
      db.prepare('DELETE FROM usage_prices WHERE provider=? AND model=?').run(
        price.provider,
        price.model
      )
    else {
      check(fields.every((field) => validUSD(price[field])))
      db.prepare('INSERT OR REPLACE INTO usage_prices VALUES(?,?,?,?,?,?)').run(
        price.provider,
        price.model,
        ...fields.map((k) => price[k])
      )
    }
    return true
  }
  const savedPrices = () => db.prepare('SELECT * FROM usage_prices ORDER BY provider,model').all()
  /** One cell per finished run. A run spans several requests, so its context size is unknown. */
  function* runs(from, to) {
    const rows = db
      .prepare(
        `SELECT t.folder,t.title,v.thread,v.provider,v.started,v.finished,v.task,v.step,v.tokens,
 coalesce(d.model,'CLI default') AS model,d.input,d.output,d.cacheRead,d.cacheWrite,d.reasoning,d.cost
 FROM turns v JOIN threads t ON t.id=v.thread LEFT JOIN usage_details d ON d.turn=v.id
 WHERE v.step!='Imported' AND v.finished IS NOT NULL AND v.started BETWEEN ? AND ?
 AND NOT EXISTS (SELECT 1 FROM copied_turns c WHERE c.id=v.id) ORDER BY v.started`
      )
      .iterate(from, to)
    for (const { started, finished, task, step, ...row } of rows)
      yield {
        ...row,
        at: started,
        turns: 1,
        agents: task,
        failed: Number(step === 'Failed'),
        completed: Number(step === 'Done'),
        durationMs: Math.max(0, finished - started)
      }
  }
  function query(p) {
    const days = p.days ?? 30
    check(periods.includes(days))
    check(p.provider == null || validProvider(p.provider))
    check(p.hidden == null || (Array.isArray(p.hidden) && p.hidden.every(validProvider)))
    for (const key of ['folder', 'thread', 'model'])
      check(p[key] == null || (typeof p[key] === 'string' && p[key].length < 32768))
    const { provider, hidden, folder, thread, model } = p
    const projects = db.prepare('SELECT DISTINCT folder FROM threads').all()
    return {
      days,
      provider,
      hidden: hidden ?? [],
      folder,
      thread,
      model,
      projects: projects.map((row) => row.folder).filter(Boolean)
    }
  }
  const savedAliases = () => db.prepare('SELECT * FROM usage_aliases ORDER BY provider,model').all()
  /** Counts one model as another, for a private or renamed one. An empty target undoes it. */
  function setAlias({ provider, model, target }) {
    check(validProvider(provider) && validModel(model) && (target === '' || validModel(target)))
    check(target !== model)
    if (target)
      db.prepare('INSERT OR REPLACE INTO usage_aliases VALUES(?,?,?)').run(provider, model, target)
    else db.prepare('DELETE FROM usage_aliases WHERE provider=? AND model=?').run(provider, model)
    return true
  }
  function invoke(p = {}) {
    if (p.op === 'alias') return setAlias(p.alias ?? {})
    if (p.op === 'price' || p.op === 'deletePrice') return setPrice(p)
    if (p.op === 'prices') return priceList(p)
    if (p.op === 'read') {
      check(periods.includes(p.days))
      return ledger?.refresh(p.days, p.force === true) ?? null
    }
    const time = now()
    const filter = query(p)
    const prices = savedPrices()
    const aliases = savedAliases()
    filter.aliases = aliases
    const { before } = span(filter.days, time)
    const more = (report) => ({
      ...report,
      prices,
      aliases,
      pricesDate: table().date,
      limits: activeLimits(time),
      reading: ledger?.available() ? ledger.status() : null
    })
    if (p.scope === 'all' && ledger?.available())
      return ledger.report(filter, prices, [...runs(before, time)], time).then(more)
    const report = createReport(filter, prices, time)
    for (const cell of runs(before, time)) report.take(cell)
    return more(report.done())
  }
  /** What a model costs when nobody set a price for it. */
  function priceList({ models }) {
    check(Array.isArray(models) && models.length <= 1000 && models.every((m) => typeof m === 'string'))
    return models.map((model) => {
      const [input, output, cacheRead, cacheWrite] = listedPrice(model)?.rate ?? []
      return input === undefined ? null : { input, output, cacheRead, cacheWrite }
    })
  }
  return {
    record,
    invoke,
    activeLimits,
    accounts: () => Object.fromEntries(accounts),
    setLimits,
    clearLimits: (index) => setLimits(index, [])
  }
}
module.exports = { createAnalytics, createMeter }
