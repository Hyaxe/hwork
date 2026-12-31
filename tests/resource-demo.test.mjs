import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import http from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { createVault } from '../electron/vault.cjs'
import { createServers } from '../electron/servers/index.cjs'
import { createDatabases } from '../electron/databases/index.cjs'
import { seedResources, startDemoServer } from '../electron/demo/resources.cjs'
import { createAgentTools } from '../electron/agent/index.cjs'
import { parseConfig } from '../electron/servers/profiles.cjs'

async function setup(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'hwork-resources-'))
  const events = [],
    confirms = []
  const ui = {
    confirm: async (value) => {
      confirms.push(value)
      return true
    },
    pick: async ({ name }) => join(root, name)
  }
  const servers = createServers(root, { ui, push: (frame) => events.push(frame) })
  const databases = createDatabases(root, { ui, servers })
  let demo
  t.after(async () => {
    servers.close()
    await databases.close()
    await demo?.close()
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  })
  demo = await seedResources({ root, servers, databases })
  return { root, events, confirms, servers, databases, server: demo.server, db: demo.databases[0] }
}
test('Explicit SSH config parsing skips wildcard hosts and does not resolve files', () => {
  assert.deepEqual(
    parseConfig(
      'Host *\n User other\nHost a b\n HostName localhost\n User orbit\n Port 2222\n IdentityFile ~/.ssh/nonexistent',
      'guest'
    ).map((x) => [x.name, x.host, x.port, x.auth]),
    [
      ['a', 'localhost', 2222, 'key'],
      ['b', 'localhost', 2222, 'key']
    ]
  )
})
test('Keyboard-interactive password only', { timeout: 10000 }, async (t) => {
  const demo = await startDemoServer({ keyboard: true })
  const root = fs.mkdtempSync(join(tmpdir(), 'hwork-keyboard-'))
  const vault = createVault(root, { store: new Map(), prompt: async () => ({ secret: demo.password }) })
  const servers = createServers(root, { vault, ui: { confirm: async () => true } })
  t.after(async () => {
    servers.close()
    vault.close()
    await demo.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const { id } = await servers('save', {
    name: 'Synthetic',
    host: demo.host,
    port: demo.port,
    username: demo.username,
    auth: 'password'
  })
  await servers('test', { id })
  assert.ok(vault.has(id))
})
test('Loopback demo terminals, SFTP mutations and execution', { timeout: 15000 }, async (t) => {
  const {
    servers,
    server: { id },
    events,
    confirms
  } = await setup(t)
  const { id: terminalId } = await servers('terminal', { id })
  await servers('input', { id, terminalId, text: 'uptime\r' })
  for (
    let i = 0;
    i < 30 && !events.some((e) => e.id === terminalId && e.data.includes('load average'));
    i++
  )
    await wait(20)
  assert.ok(
    events.some((e) => e.event === 'term' && e.id === terminalId && e.data.includes('load average'))
  )
  assert.match((await servers('attach', { id, terminalId })).output, /42 days/)
  assert.equal((await servers('list'))[0].terminals.length, 2)
  await servers('closeTerminal', { id, terminalId })
  assert.match((await servers('exec', { id, command: 'systemctl status' })).output, /running/)
  await assert.rejects(
    servers('exec', { id, command: 'tail -f /var/log/api.log', timeout: 150 }),
    /timed out/
  )
  const pending = servers('exec', { id, command: 'tail -f /var/log/api.log', requestId: 'job' })
  await servers('cancel', { id, requestId: 'job' })
  await assert.rejects(pending, /cancelled/)
  await servers('mkdir', { id, path: '/tmp/example' })
  await servers('write', { id, path: '/tmp/example/a', text: 'abc' })
  await servers('rename', { id, path: '/tmp/example/a', to: '/tmp/example/b' })
  assert.equal(await servers('read', { id, path: '/tmp/example/b' }), 'abc')
  await assert.rejects(servers('write', { id, path: '/tmp/example/b', text: 'new', create: true }))
  assert.equal(await servers('read', { id, path: '/tmp/example/b' }), 'abc')
  await servers('write', { id, path: '/tmp/example/c', text: 'new', create: true })
  assert.equal(await servers('read', { id, path: '/tmp/example/c' }), 'new')
  await servers('delete', { id, path: '/tmp/example/c' })
  assert.equal((await servers('files', { id, path: '/tmp/example' })).entries[0].name, 'b')
  await servers('delete', { id, path: '/tmp/example/b' })
  await servers('delete', { id, path: '/tmp/example' })
  assert.equal(confirms.length, 3)
  await servers('reconnect', { id })
  assert.equal((await servers('list'))[0].terminals.length, 1)
})
test(
  'Demo relational schema, pagination, row operations, history, export and global search',
  { timeout: 15000 },
  async (t) => {
    const {
      databases: db,
      db: { id },
      root,
      confirms
    } = await setup(t)
    const schema = await db('schema', { id })
    const orders = schema.tables.find((t) => t.name === 'orders')
    assert.ok(orders.rows >= 4000)
    assert.ok(orders.indexes.length)
    assert.equal(orders.foreignKeys[0].table, 'customers')
    assert.match(await db('ddl', { id, table: 'orders' }), /CREATE TABLE orders/)
    assert.ok(schema.tables.some((t) => t.kind === 'view'))
    const search = await db('search', { text: 'tracking' })
    assert.equal(search.filter((m) => m.kind === 'column').length, 2)
    assert.equal((await db('search', { text: 'sales by city' }))[0].kind, 'saved')
    const result = await db('run', {
      id,
      sql: 'SELECT o.id, upper(c.name) FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.id<=:max',
      params: { max: 20 },
      sort: { column: 0, desc: true },
      page: 1,
      pageSize: 5
    })
    assert.equal(result.total, 20)
    assert.equal(result.rows[0][0], 15)
    assert.equal(result.types[0], 'INTEGER')
    assert.equal((await db('library', { id })).filter((q) => !q.title).length, 1)
    await db('history', { id, enabled: false })
    await db('run', { id, sql: 'SELECT 1' })
    assert.equal((await db('library', { id })).filter((q) => !q.title).length, 1)
    await db('export', { id, ...result, format: 'csv' })
    assert.ok(fs.readFileSync(join(root, 'results.csv'), 'utf8').includes('15'))
    const table = 'customers',
      key = { id: 9999 }
    assert.equal((await db('insert', { id, table, values: { ...key, name: 'Sample' } })).affected, 1)
    await assert.rejects(db('update', { id, table, key: {}, values: { name: 'Test' } }), /primary key/)
    assert.equal((await db('update', { id, table, key, values: { name: 'Test' } })).affected, 1)
    assert.equal((await db('deleteRow', { id, table, key })).affected, 1)
    assert.equal(confirms.length, 0)
    await db('run', { id, sql: 'UPDATE customers SET name=name', write: true })
    assert.equal(confirms.length, 1)
    await db('edit', { id, environment: 'production' })
    await db('run', { id, sql: 'UPDATE customers SET name=name WHERE id=1', write: true })
    assert.equal(confirms.length, 2)
  }
)
test(
  'MCP over HTTP authenticates and scopes approvals, expiry, revocation and audit',
  { timeout: 15000 },
  async (t) => {
    const { servers, databases, root, db, server } = await setup(t)
    const catalog = new DatabaseSync(join(root, 'workspace.sqlite'))
    catalog.exec(
      "CREATE TABLE threads(id TEXT,folder TEXT,archived INTEGER);CREATE TABLE linked(folder TEXT,key TEXT);INSERT INTO threads VALUES('chat-A','first',0),('other','second',0)"
    )
    catalog.prepare('INSERT INTO linked VALUES(?,?)').run('first', 'databases:' + db.id)
    catalog.close()
    const asks = [],
      notified = []
    let answer = 'once'
    const agent = createAgentTools({
      root,
      servers,
      databases,
      changed: (id) => notified.push(id),
      ask: async (p) => {
        asks.push(p)
        return answer
      }
    })
    const httpServer = http.createServer(agent.handle)
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    t.after(() => {
      agent.close()
      httpServer.closeAllConnections()
      httpServer.close()
    })
    agent.setOrigin('http://127.0.0.1:' + httpServer.address().port)
    const thread = 'chat-A',
      endpoint = agent.endpoint(thread, 'turn-A')
    const post = (method, params, ep = endpoint) =>
      fetch(ep.url, {
        method: 'POST',
        headers: { ...ep.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      })
    const call = async (name, args, ep) =>
      (await (await post('tools/call', { name, arguments: args }, ep)).json()).result
    assert.equal((await fetch(endpoint.url)).status, 401)
    assert.equal((await (await post('tools/list')).json()).result.tools.length, 16)
    const found = (await call('list_resources', {})).content[0].text
    assert.match(found, /Orbit Commerce/)
    assert.doesNotMatch(found, /Orbit Edge|Orbit Fulfillment/)
    assert.equal(asks.length, 0)
    const args = { resource: db.id, sql: "SELECT 'private-test-literal'" }
    assert.match((await call('db_query', args)).content[0].text, /private-test-literal/)
    assert.deepEqual(await agent.grants('list', { thread }), [])
    answer = 'chat'
    await call('db_query', args)
    assert.deepEqual(notified, [thread])
    answer = 'deny'
    assert.ok(!(await call('db_query', args)).isError)
    assert.equal(asks.length, 2)
    assert.match((await call('db_schema', { resource: db.id })).content[0].text, /customers/)
    assert.ok((await call('db_query', { ...args, sql: 'DELETE FROM customers' })).isError)
    assert.equal(asks.length, 2)
    assert.ok((await call('db_execute', { resource: db.id, sql: 'DELETE FROM customers' })).isError)
    assert.ok((await call('db_query', args, agent.endpoint('other', 'turn-B'))).isError)
    await databases('edit', { id: db.id, name: 'Changed' })
    assert.ok((await call('db_query', args)).isError)
    const writeScope = { thread, kind: 'databases', resource: db.id, level: 'write' }
    await agent.grants('set', writeScope)
    const changed = await call('db_execute', {
      resource: db.id,
      sql: 'UPDATE customers SET city=:city WHERE id=1',
      params: { city: 'Synthetic' }
    })
    assert.match(changed.content[0].text, /"affected":1/)
    assert.match(
      (await call('db_query', { resource: db.id, sql: 'SELECT city FROM customers WHERE id=1' }))
        .content[0].text,
      /Synthetic/
    )
    await agent.grants('revoke', writeScope)
    const scope = { thread, kind: 'servers', resource: server.id, level: 'write' }
    await agent.grants('set', { ...scope, expires: Date.now() + 100 })
    await wait(130)
    assert.deepEqual(await agent.grants('list', { thread }), [])
    await agent.grants('set', scope)
    assert.match((await call('ssh_list_files', { resource: server.id })).content[0].text, /README/)
    assert.match(
      (await call('ssh_read_file', { resource: server.id, path: '/home/orbit/README.txt' })).content[0]
        .text,
      /commerce sandbox/
    )
    assert.match(
      (await call('ssh_run', { resource: server.id, command: 'uptime' })).content[0].text,
      /load average/
    )
    const job = call('ssh_run', { resource: server.id, command: 'tail -f /var/log/api.log' })
    await wait(150)
    await agent.grants('revoke', scope)
    assert.ok((await job).isError)
    assert.doesNotMatch(
      fs.readFileSync(join(root, 'resource-audit.jsonl'), 'utf8'),
      /private-test-literal|api.log/
    )
    endpoint.close()
    assert.equal((await post('tools/list')).status, 401)
  }
)
