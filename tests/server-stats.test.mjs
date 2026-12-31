import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import ssh2 from 'ssh2'
import { startDemoServer } from '../electron/demo/ssh.cjs'
import servers from '../electron/servers/index.cjs'
import { compare, parse } from '../electron/servers/stats.cjs'
import { level, speed, uptime } from '../src/lib/servers/stats.ts'

const sample = ({ busy = 100, idle = 900, up = 1000, sent = 5000 } = {}) => `@@begin
@@host
ip-10-0-0-1
@@cpu
cpu  ${busy} 0 0 ${idle} 0 0 0 0 50 0
@@cores
2
@@memory
MemTotal:        2000000 kB
MemFree:          100000 kB
MemAvailable:     500000 kB
SwapTotal:             0 kB
SwapFree:              0 kB
@@load
0.10 0.20 0.30 1/100 42
@@uptime
${up}.00 900.00
@@routes
Iface	Destination	Gateway
eth0	00000000	0100000A
docker0	000011AC	00000000
@@network
Inter-|   Receive  |  Transmit
 face |bytes packets
    lo: 777 0 0 0 0 0 0 0 777 0 0 0 0 0 0 0
  eth0:${sent * 2} 0 0 0 0 0 0 0 ${sent} 0 0 0 0 0 0 0
docker0: 999 0 0 0 0 0 0 0 999 0 0 0 0 0 0 0
@@users
ubuntu pts/0 2026-12-31 10:00
ubuntu pts/1 2026-12-31 10:01
@@disks
Filesystem 1024-blocks Used Available Capacity Mounted on
tmpfs 100 1 99 1% /run
/dev/root 1000 760 190 80% /
/dev/loop1 100 100 0 100% /snap/core/1
/dev/xvda16 200 50 150 25% /boot
/dev/xvda16 200 50 150 25% /var/backup of boot
overlay 1000 760 190 80% /var/lib/docker/overlay2/x/merged
`

test('A sample becomes totals, and two become rates', () => {
  const first = parse(sample())
  assert.equal(compare(first, null).cpu, null)
  assert.equal(compare(first, null).network.up, null)
  const now = compare(parse(sample({ busy: 150, idle: 950, up: 1002, sent: 9000 })), first)
  assert.equal(now.cpu, 50)
  assert.deepEqual(now.network, { up: 2000, down: 4000, sent: 9000, received: 18000 })
  assert.deepEqual(now.memory, { used: 1500000 * 1024, total: 2000000 * 1024 })
  assert.equal(now.swap, null)
  assert.equal(now.cores, 2)
  assert.deepEqual(now.load, [0.1, 0.2, 0.3])
  assert.deepEqual(now.users, [{ name: 'ubuntu', count: 2 }])
  assert.deepEqual(
    now.disks.map((disk) => [disk.mount, disk.percent]),
    [
      ['/', 80],
      ['/boot', 25]
    ]
  )
  // Counters that start over never give a negative rate.
  assert.equal(compare(parse(sample({ up: 1004, sent: 1 })), first).network.up, 0)
  assert.equal(parse('@@begin\n@@host\nmac\n@@cpu\n@@memory\n'), null)
})

test('Stats read as short text', () => {
  assert.equal(speed(null), '–')
  assert.equal(speed(1000), '8 kb/s')
  assert.equal(speed(125000), '1.0 Mb/s')
  assert.equal(speed(125e6), '1.0 Gb/s')
  assert.equal(uptime(59 * 60), '59 min')
  assert.equal(uptime(3 * 3600 + 60), '3 h 1 min')
  assert.equal(uptime(5 * 86400), '5 days')
  assert.deepEqual([79, 80, 95].map(level), ['calm', 'high', 'full'])
})

async function connected(t, target) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'server-stats-'))
  const call = servers.createServers(root)
  t.after(async () => {
    call.close()
    await target.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const { id } = await call.seed(
    {
      name: 'Fixture',
      host: target.host,
      port: target.port,
      username: target.username,
      auth: 'password'
    },
    target.password,
    target.fingerprint
  )
  await assert.rejects(call('stats', { id }), /Not connected/)
  await call('connect', { id })
  return { call, id }
}

test('A connected server reports live stats, shared between windows', { timeout: 15000 }, async (t) => {
  const { call, id } = await connected(t, await startDemoServer())
  const [one, two] = await Promise.all([call('stats', { id }), call('stats', { id })])
  assert.equal(one, two)
  assert.equal(one.cpu, null)
  assert.equal(one.host, 'orbit-edge')
  await wait(600)
  const next = await call('stats', { id })
  assert.ok(next.cpu >= 0 && next.cpu <= 100)
  assert.ok(next.network.up > 0)
  assert.equal(next.history.length, 1)
  assert.equal(await call('stats', { id }), next)
  await call('disconnect', { id })
  await assert.rejects(call('stats', { id }), /Not connected/)
})

test('A server without a shell says so once', { timeout: 15000 }, async (t) => {
  let runs = 0
  const fixture = new ssh2.Server(
    { hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private] },
    (client) => {
      client.on('error', () => {})
      client.on('authentication', (ctx) =>
        ctx.method === 'password' ? ctx.accept() : ctx.reject(['password'])
      )
      client.on('session', (accept) => {
        const session = accept()
        session.on('pty', (yes) => yes())
        session.on('shell', (yes) => yes().on('error', () => {}))
        session.on('exec', (yes) => {
          runs++
          const stream = yes()
          stream.on('error', () => {})
          stream.stderr.write("'sh' is not recognized")
          stream.exit(1)
          stream.end()
          stream.close()
        })
      })
    }
  )
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'server-stats-'))
  const call = servers.createServers(root, { ui: { confirm: async () => true } })
  t.after(() => {
    call.close()
    fixture.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const { id } = await call.seed(
    { name: 'Other', host: '127.0.0.1', port: fixture.address().port, username: 'x', auth: 'password' },
    'synthetic',
    null
  )
  await call('connect', { id })
  assert.deepEqual(await call('stats', { id }), { supported: false })
  assert.deepEqual(await call('stats', { id }), { supported: false })
  assert.equal(runs, 1)
})
