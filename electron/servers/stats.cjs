const { request } = require('./network.cjs')

const every = 2000
/** A sampler nobody asked for this long is closed, and its counters are too old to compare. */
const idle = 10000
const patience = 10000
const kept = 60

/*
 * One `sh` stays open per connection and prints a sample for each line it is sent, so nothing keeps
 * running on the server once the channel closes. Only reads, POSIX sh and BusyBox compatible.
 * df is asked for local file systems first, because an unreachable network mount blocks it.
 */
const script = `LC_ALL=C; export LC_ALL
hwork_sample() {
echo @@begin
echo @@host; uname -n
echo @@cpu; head -n 1 /proc/stat
echo @@cores; grep -c '^cpu[0-9]' /proc/stat
echo @@memory; grep -E '^(MemTotal|MemFree|MemAvailable|Buffers|Cached|SReclaimable|SwapTotal|SwapFree):' /proc/meminfo
echo @@load; cat /proc/loadavg
echo @@uptime; cat /proc/uptime
echo @@routes; cat /proc/net/route
echo @@network; cat /proc/net/dev
echo @@users; who
echo @@disks; hwork_disks=$(df -kPl); [ -n "$hwork_disks" ] || hwork_disks=$(df -kP); echo "$hwork_disks"
echo @@end
} </dev/null 2>/dev/null
`

function sections(text) {
  const found = {}
  let rows = []
  for (const line of text.split(/\r?\n/)) {
    const name = /^@@([a-z]+)$/.exec(line)?.[1]
    if (name) found[name] = rows = []
    else if (line.trim()) rows.push(line)
  }
  return found
}

const virtual = /^(lo|veth|docker|br-|virbr|cni|flannel|cali|vnet|tap|ifb|dummy)/
const hidden = /^\/(dev|proc|sys|run|snap|var\/snap|var\/lib\/(docker|containers|kubelet))(\/|$)/
const memoryOnly = /^(tmpfs|devtmpfs|udev|shm|none|efivarfs|ramfs)$/

/** Reads one sample. `cpu` and `network` stay raw counters until `compare` turns them into rates. */
function parse(text) {
  const part = sections(text)
  const ticks = part.cpu?.[0]
    ?.match(/^cpu\s+(.+)/)?.[1]
    .trim()
    .split(/\s+/)
    .map(Number)
  const memory = Object.fromEntries(
    (part.memory ?? []).map((line) => {
      const [, name, size] = /^(\w+):\s+(\d+)/.exec(line) ?? []
      return [name, Number(size) * 1024]
    })
  )
  // Without these two there is no Linux behind the shell.
  if (!(ticks?.length >= 4) || ticks.some(Number.isNaN) || !memory.MemTotal) return null
  // Guest time is already part of user time.
  const total = ticks.slice(0, 8).reduce((sum, value) => sum + value, 0)
  const available =
    memory.MemAvailable ??
    (memory.MemFree || 0) + (memory.Buffers || 0) + (memory.Cached || 0) + (memory.SReclaimable || 0)

  const interfaces = {}
  for (const line of part.network ?? []) {
    const [, name, rest] = /^\s*([^\s:]+):\s*(.+)/.exec(line) ?? []
    const numbers = rest?.trim().split(/\s+/).map(Number)
    if (numbers?.length >= 9) interfaces[name] = { received: numbers[0], sent: numbers[8] }
  }
  // Bridges and container links repeat the traffic of the interface that leads outside.
  const routed = new Set(
    (part.routes ?? [])
      .map((line) => line.trim().split(/\s+/))
      .filter(([name, target]) => target === '00000000' && interfaces[name])
      .map(([name]) => name)
  )
  const network = Object.fromEntries(
    Object.entries(interfaces).filter(([name]) =>
      routed.size ? routed.has(name) : !virtual.test(name)
    )
  )

  const users = new Map()
  for (const line of part.users ?? []) {
    const name = line.trim().split(/\s+/)[0].slice(0, 64)
    users.set(name, (users.get(name) || 0) + 1)
  }

  const disks = new Map()
  for (const line of part.disks ?? []) {
    const row = /^(.+?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(\/.*)$/.exec(line)
    if (!row) continue
    const [, device, size, used, , percent, mount] = row
    const root = mount === '/'
    if (
      !Number(size) ||
      (!root && (memoryOnly.test(device) || device === 'overlay' || hidden.test(mount)))
    )
      continue
    // One device mounted twice is one disk. Its shortest path names it.
    const seen = disks.get(device)
    if (seen && seen.mount.length <= mount.length) continue
    disks.set(device, {
      mount: mount.slice(0, 256),
      used: Number(used) * 1024,
      total: Number(size) * 1024,
      percent: Number(percent)
    })
  }

  return {
    host: (part.host?.[0] ?? '').trim().slice(0, 253),
    cores: Number(part.cores?.[0]) || null,
    cpu: { total, idle: ticks[3] + (ticks[4] || 0) },
    load: (part.load?.[0] ?? '').split(/\s+/).slice(0, 3).map(Number).filter(Number.isFinite),
    memory: { used: Math.max(0, memory.MemTotal - available), total: memory.MemTotal },
    swap: memory.SwapTotal
      ? { used: memory.SwapTotal - (memory.SwapFree || 0), total: memory.SwapTotal }
      : null,
    uptime: Number.parseFloat(part.uptime?.[0]) || 0,
    network,
    users: Array.from(users, ([name, count]) => ({ name, count })),
    disks: [...disks.values()]
      .sort((a, b) => (b.mount === '/') - (a.mount === '/') || a.mount.localeCompare(b.mount))
      .slice(0, 32)
  }
}

/** Turns counters into what happened since the sample before. The server's own clock sets the time. */
function compare(now, before) {
  const seconds = before ? now.uptime - before.uptime : 0
  const span = before ? now.cpu.total - before.cpu.total : 0
  const waited = before ? now.cpu.idle - before.cpu.idle : 0
  const sum = (field) => Object.values(now.network).reduce((all, row) => all + row[field], 0)
  const rate = (field) => {
    if (!(seconds > 0)) return null
    let moved = 0
    for (const [name, row] of Object.entries(now.network))
      if (before.network[name]) moved += Math.max(0, row[field] - before.network[name][field])
    return moved / seconds
  }
  return {
    ...now,
    cpu: span > 0 ? Math.min(100, Math.max(0, (1 - waited / span) * 100)) : null,
    network: {
      up: rate('sent'),
      down: rate('received'),
      sent: sum('sent'),
      received: sum('received')
    }
  }
}

async function open(session, monitor) {
  const stream = await request((done) => session.client.exec('sh', done))
  if (session.closed) {
    stream.destroy()
    throw Error('Disconnected.')
  }
  monitor.stream = stream
  monitor.text = ''
  stream.setEncoding('utf8')
  stream.stderr.resume()
  stream.on('data', (chunk) => {
    monitor.text += chunk
    if (monitor.text.length > 262144) return stream.close()
    const end = monitor.text.search(/^@@end\r?$/m)
    if (end < 0) return
    const text = monitor.text.slice(0, end)
    monitor.text = ''
    monitor.settle?.(text.slice(Math.max(0, text.lastIndexOf('@@begin'))))
  })
  stream.on('error', () => stream.destroy())
  stream.on('close', () => {
    if (monitor.stream !== stream) return
    monitor.stream = null
    monitor.settle?.(null)
  })
  stream.write(script)
}

async function sample(session, monitor) {
  if (!monitor.stream) await open(session, monitor)
  const text = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      const { stream } = monitor
      monitor.stream = null
      stream?.close()
      monitor.settle?.(null)
    }, patience)
    monitor.settle = (value) => {
      clearTimeout(timer)
      monitor.settle = null
      resolve(value)
    }
    monitor.stream.write('hwork_sample\n')
  })
  if (session.closed) throw Error('Disconnected.')
  const now = text === null ? null : parse(text)
  if (!now) {
    if (monitor.last) throw Error('The server did not report its stats.')
    // It never answered: no POSIX shell, no Linux, or an account limited to one command.
    monitor.unsupported = true
    monitor.stream?.close()
    return { supported: false }
  }
  const at = Date.now()
  if (at - monitor.at > idle) {
    monitor.before = null
    monitor.history = []
  }
  const result = compare(now, monitor.before)
  if (result.cpu !== null) monitor.history = [...monitor.history, result.cpu].slice(-kept)
  monitor.before = now
  monitor.at = at
  monitor.last = { supported: true, ...result, history: monitor.history }
  return monitor.last
}

/** The load of a connected server. Windows that ask at the same time share one sample. */
function stats(session) {
  const monitor = (session.monitor ??= { stream: null, at: 0, before: null, last: null, history: [] })
  if (monitor.unsupported) return Promise.resolve({ supported: false })
  clearTimeout(monitor.timer)
  monitor.timer = setTimeout(() => monitor.stream?.end(), idle)
  monitor.timer.unref()
  if (monitor.pending) return monitor.pending
  // The first sample has no rates yet, so the second may follow sooner.
  const fresh = monitor.last?.cpu == null ? every / 4 : every * 0.75
  if (monitor.last && Date.now() - monitor.at < fresh) return Promise.resolve(monitor.last)
  return (monitor.pending = sample(session, monitor).finally(() => (monitor.pending = null)))
}

module.exports = { stats, script, parse, compare }
