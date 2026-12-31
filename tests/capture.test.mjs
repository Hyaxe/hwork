import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { createAgentTools } from '../electron/agent/index.cjs'
import { createWorkspace } from '../electron/workspace.cjs'
import { findBrowser, tool } from '../electron/agent/capture.cjs'
import { describe } from '../src/lib/chat/work.ts'

const skip = !findBrowser() && 'Needs Chrome or Edge.'
async function listen(t, handler, host = '127.0.0.1') {
  const server = http.createServer(handler).listen(0, host)
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return 'http://' + host + ':' + server.address().port
}
async function setup(t, policy = 'request') {
  const root = mkdtempSync(join(tmpdir(), 'hwork-capture-'))
  const hits = []
  const state = { policy }
  const agent = createAgentTools({
    root,
    servers: async () => [],
    databases: async () => [],
    ask: () => 'deny',
    captures: () => state.policy
  })
  const own = await listen(t, (req, res) => {
    if (req.method !== 'POST') hits.push(req.url)
    return agent.handle(req, res)
  })
  agent.setOrigin(own)
  t.after(() => {
    agent.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  const rpc = async (endpoint, method, params) => {
    const response = await fetch(endpoint.url, {
      method: 'POST',
      headers: endpoint.headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    })
    return (await response.json()).result
  }
  return {
    root,
    own,
    hits,
    state,
    endpoint: (access = 'edits', turn = 'turn') => agent.endpoint('thread', turn, { access }),
    names: async (endpoint) => (await rpc(endpoint, 'tools/list')).tools.map((x) => x.name),
    take: (endpoint, args) => rpc(endpoint, 'tools/call', { name: 'capture_page', arguments: args })
  }
}

test('a chat only hears of captures that it can take', { skip }, async (t) => {
  const s = await setup(t)
  assert.ok((await s.names(s.endpoint())).includes('capture_page'))
  assert.ok(!(await s.names(s.endpoint('plan'))).includes('capture_page'))
  assert.match((await s.take(s.endpoint('plan'), { url: s.own })).content[0].text, /cannot take/)
  s.state.policy = 'off'
  assert.ok(!(await s.names(s.endpoint())).includes('capture_page'))
  const refused = await s.take(s.endpoint(), { url: 'http://localhost:1' })
  assert.equal(refused.isError, true)
  assert.match(refused.content[0].text, /cannot take/)
  assert.equal(tool('request', 'edits', null), null)
  assert.match(tool('changes', 'edits').description, /once at the end/)
  assert.doesNotMatch(tool('request', 'edits').description, /once at the end/)
})

test('a picture shows the page, its errors and where the file is', { skip }, async (t) => {
  const s = await setup(t)
  const site = await listen(t, (req, res) => {
    if (req.url !== '/') return res.writeHead(404).end()
    res.setHeader('Content-Type', 'text/html')
    res.end(
      `<body style="margin:0;background:#00f"><div id="late" hidden>Late</div><div style="height:2000px"></div>
      <img src="${s.own}/secret"><script src="/missing.js"></script>
      <script>setTimeout(() => (late.hidden = false), 200); throw Error('Broken menu')</script>`
    )
  })
  const { content, isError } = await s.take(s.endpoint(), {
    url: site,
    width: 400,
    height: 300,
    full_page: true,
    wait_for: '#late'
  })
  assert.ok(!isError, content[0].text)
  assert.match(content[0].text, /answered 200/)
  assert.match(content[0].text, /Error: Broken menu/)
  assert.match(content[0].text, /404 .*missing\.js/)
  assert.deepEqual(s.hits, [], 'The page reached hwork')
  const file = /!\[Page\]\(<(.+)>\)/.exec(content[0].text)[1]
  const meta = await sharp(file).metadata()
  assert.equal(meta.width, 400)
  assert.ok(meta.height > 2000)
  const [r, , b] = await sharp(file)
    .extract({ left: 200, top: 1000, width: 1, height: 1 })
    .raw()
    .toBuffer()
  assert.deepEqual([r, b], [0, 255])
  const seen = await sharp(Buffer.from(content[1].data, 'base64')).metadata()
  assert.equal(seen.format, 'jpeg')
  assert.ok(seen.height <= 1568)
})

test('only pages of this computer can be captured', { skip }, async (t) => {
  const s = await setup(t)
  // Stands for another computer: only the usual names of this one are accepted.
  const other = await listen(t, (req, res) => res.end('Elsewhere'), '127.0.0.2')
  const site = await listen(t, (req, res) => {
    const to = { '/out': other + '/', '/in': s.own + '/' }[req.url]
    if (to) return res.writeHead(302, { Location: to }).end()
    res.setHeader('Content-Type', 'text/html')
    res.end(`<script>location.href = '${s.own}/'</script>`)
  })
  const endpoint = s.endpoint()
  for (const url of [
    'https://example.com',
    'file:///C:/Windows/win.ini',
    'http://localhost.example.com',
    'http://192.168.0.1',
    'http://user:pass@localhost:3000',
    other,
    s.own,
    s.own.replace('127.0.0.1', 'localhost')
  ]) {
    const { isError, content } = await s.take(endpoint, { url })
    assert.ok(isError, url)
    assert.match(content[0].text, /Only http and https pages on localhost/, url)
  }
  for (const url of [site + '/out', site + '/in', 'http://localhost:1']) {
    const { isError, content } = await s.take(endpoint, { url })
    assert.ok(isError, url + ' ' + content[0].text)
  }
  const { content } = await s.take(endpoint, { url: site + '/script' })
  assert.doesNotMatch(content[0].text, new RegExp(s.own))
  assert.deepEqual(s.hits, [], 'The page reached hwork')
  for (const args of [{}, { url: site, width: 5 }, { url: site, path: 'C:/x.png' }])
    assert.ok((await s.take(endpoint, args)).isError)
})

test('captures end with the turn and have a limit', { skip }, async (t) => {
  const s = await setup(t)
  let asked
  const reached = new Promise((resolve) => (asked = resolve))
  const slow = await listen(t, () => asked())
  const endpoint = s.endpoint()
  const waiting = s.take(endpoint, { url: slow })
  await reached
  const start = Date.now()
  endpoint.close()
  const { isError, content } = await waiting
  assert.ok(isError)
  assert.match(content[0].text, /Stopped/)
  assert.ok(Date.now() - start < 5000)
  assert.ok(!existsSync(join(s.root, 'captures')) || !readdirSync(join(s.root, 'captures')).length)

  const next = s.endpoint('edits', 'next')
  const many = await Promise.all(
    Array.from({ length: 7 }, () => s.take(next, { url: 'http://localhost:1' }))
  )
  assert.equal(many.filter((x) => /already took 6/.test(x.content[0].text)).length, 1)
})

test('a step names the page whether its input is stored as text or not', () => {
  const step = { id: 'x', kind: 'tool', status: 'done', name: 'mcp__hwork__capture_page' }
  const input = { url: 'http://localhost:1/' }
  for (const given of [input, JSON.stringify(input)])
    assert.equal(describe({ ...step, input: given }).subject, input.url)
  assert.equal(describe({ ...step, input: '{"url":' }).subject, '')
})

test('the setting is kept and refuses other values', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-capture-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  let ws = createWorkspace(root, { test: true, push() {} })
  assert.equal(await ws.invoke('captures'), 'request')
  assert.equal(await ws.invoke('captures', { value: 'off' }), 'off')
  await assert.rejects(ws.invoke('captures', { value: 'always' }))
  ws.close()
  ws = createWorkspace(root, { test: true, push() {} })
  assert.equal(ws.captures(), 'off')
  ws.close()
})
