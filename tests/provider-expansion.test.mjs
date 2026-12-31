import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createWorkspace } from '../electron/workspace.cjs'
import { definitions, names, validProvider } from '../electron/providers/registry.cjs'
import { start } from '../electron/providers/acp.cjs'
import { start as pi } from '../electron/providers/pi.cjs'
import extension from '../electron/providers/pi-extension.mjs'
import { validId } from '../electron/sessions.cjs'
import { catalog, remember } from '../electron/providers/catalog.cjs'

const fake = String.raw`
const send=v=>console.log(JSON.stringify(v))
const sessionId='sample-42'
let pending
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method,params:p,result,type}=JSON.parse(line)
 const ok=data=>send(type?{id,type:'response',command:type,success:true,data}:{id,result:data})
 if(type) {
    if(type==='get_state')return ok({sessionFile:require('node:path').resolve('sample.jsonl')})
    if(type==='get_commands')return ok({commands:[{name:'hwork-access'}]})
    if(type==='prompt'){
      ok({})
      send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'hello'}})
      send({type:'message_end',message:{role:'assistant',usage:{input:4,output:2}}})
      return send({type:'agent_settled'})
    }
    return ok({})
 }
 if(method==='initialize')return ok({agentCapabilities:{loadSession:true,sessionCapabilities:{resume:{}},mcpCapabilities:{http:true},promptCapabilities:{image:true}}})
 if(method==='authenticate')return ok({})
 if(['session/new','session/load','session/resume'].includes(method)){
   if(p.mcpServers[0].headers[0].value!=='Bearer synthetic-only')process.exit(3)
   return ok({sessionId,configOptions:[{id:'model'},{id:'mode'},{id:'effortLevel',category:'thought_level'}]})
 }
 if(method==='session/set_config_option')return ok({})
 if(method==='session/prompt'){
   if(p.prompt[1].data!=='AA==')process.exit(4)
   pending=id
   return send({id:44,method:'session/request_permission',params:{sessionId,toolCall:{kind:'execute',title:'Run'},options:[{name:'Once',kind:'allow_once',optionId:'once'}]}})
 }
 if(id===44&&result.outcome.optionId==='once'){
   send({method:'session/update',params:{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{text:'hello'}}}})
   return send({id:pending,result:{stopReason:'end_turn',usage:{inputTokens:4,outputTokens:2}}})
 }
 process.exit(5)
})
`
function launch(t, index, access = 'ask') {
  const events = [],
    sent = []
  let args, driver, resolve
  const done = new Promise((r) => (resolve = r))
  const piDriver = definitions[index].driver === 'pi'
  const resume = piDriver ? join(process.cwd(), 'sample.jsonl') : 'sample-42'
  driver = (piDriver ? pi : start)(
    {
      index,
      access,
      resume,
      model: 'sample/model',
      effort: 'high',
      folder: process.cwd(),
      launchMode: '--acp',
      endpoint: { url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer synthetic-only' } },
      launch(_, a, options) {
        args = a
        assert.doesNotMatch(a.join(' '), /synthetic-only/)
        const child = spawn(process.execPath, ['-e', fake], options)
        const write = child.stdin.write.bind(child.stdin)
        child.stdin.write = (line) => {
          sent.push(JSON.parse(line))
          return write(line)
        }
        return child
      }
    },
    (e) => {
      events.push(e)
      if (e.event === 'request') driver.respond(e.request.id, { option: 'once' })
      if (e.event === 'complete') resolve(e)
    }
  )
  t.after(driver.close)
  return { driver, events, sent, args, done }
}
const input = { prompt: 'test', images: [{ url: 'data:image/png;base64,AA==' }] }
for (const [index, d] of definitions.entries()) {
  if (!['pi', 'acp'].includes(d.driver)) continue
  test(
    names[index] + ' negotiates a resumed synthetic session over stdio',
    { timeout: 10000 },
    async (t) => {
      const { driver, events, sent, args, done } = launch(t, index)
      await driver.send(input)
      assert.equal((await done).step, 'Done')
      assert.ok(events.some((e) => e.event === 'delta' && e.text === 'hello'))
      assert.ok(events.some((e) => e.usage?.input === 4))
      if (d.driver === 'pi') {
        assert.deepEqual(args.slice(0, 3), ['--mode', 'rpc', '--session'])
        assert.ok(
          sent.some((e) => e.type === 'set_model' && e.provider === 'sample' && e.modelId === 'model')
        )
        assert.ok(sent.some((e) => e.type === 'set_thinking_level' && e.level === 'high'))
        return
      }
      assert.ok(events.some((e) => e.event === 'request'))
      const config = Object.fromEntries(
        sent.filter((e) => e.params?.configId).map((e) => [e.params.configId, e.params.value])
      )
      assert.equal(config.model, 'sample/model')
      assert.equal(config.effortLevel, 'high')
      if (d.registry) assert.deepEqual(args, ['--acp'])
      if (d.binary === 'agy') {
        assert.equal(args[0], 'acp')
        assert.equal(sent[1].params.methodId, 'oauth-personal')
        assert.equal(sent[2].method, 'session/resume')
        assert.equal(config.mode, 'default')
      }
      if (d.binary === 'grok')
        assert.deepEqual(args, ['--permission-mode', 'default', 'agent', 'stdio'])
      if (d.binary === 'fx') assert.equal(config.mode, 'ask')
      if (d.binary === 'kiro-cli') {
        assert.deepEqual(args, ['acp', '--agent-engine=v3', '--auth-method=cli'])
        assert.equal(config.autopilot, 'off')
      }
    }
  )
}
test('ACP fails closed before sending a Plan prompt to an agent without Plan', async (t) => {
  const { driver, sent } = launch(t, names.indexOf('Antigravity'), 'plan')
  await assert.rejects(driver.send(input), /read-only Plan/)
  assert.ok(!sent.some((e) => e.method === 'session/prompt'))
})
test('Pi approval hook denies unapproved tools and keeps the endpoint out of shell environments', async () => {
  let hook
  process.env.HWORK_PI_ACCESS = 'ask'
  process.env.HWORK_PI_ENDPOINT = 'null'
  extension({
    registerCommand() {},
    on(_, fn) {
      hook = fn
    }
  })
  delete process.env.HWORK_PI_ACCESS
  assert.equal(process.env.HWORK_PI_ENDPOINT, undefined)
  assert.equal(
    (await hook({ toolName: 'bash', input: {} }, { ui: { confirm: async () => false } })).block,
    true
  )
})
test('catalog skips absent and SDK-only drivers and validates persisted identifiers', async () => {
  const rows = await catalog(
    definitions.map(() => ({ exe: '' })),
    true
  )
  assert.ok(rows.every((r) => !r.installed && !r.version))
  assert.deepEqual(names.slice(0, 3), ['Codex', 'Claude', 'OpenCode'])
  assert.equal(names.length, definitions.length)
  assert.equal(validProvider(names.length), false)
  assert.equal(validId(6, '../file'), false)
  assert.equal(validId(8, '--session'), false)
  assert.ok(validId(8, join(process.cwd(), 'file.jsonl')))
})
test('old settings and named presets extend without overwriting their first three rows', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hwork-migration-'))
  const db = new DatabaseSync(join(root, 'workspace.sqlite'))
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)')
  const rows = names
    .slice(0, 3)
    .map((name, i) => ({ exe: 'fixture', name, profileId: 'custom-' + i, model: 'm' + i }))
  const groups = rows.map((row) => ({
    active: row.profileId,
    enabled: true,
    entries: [{ ...row, id: row.profileId }]
  }))
  const save = db.prepare('INSERT INTO settings VALUES(?,?)')
  save.run('providers', JSON.stringify(rows))
  save.run('providerPresets', JSON.stringify({ revision: 7, groups }))
  db.close()
  const w = createWorkspace(root, { test: true })
  t.after(() => {
    w.close()
    rmSync(root, { recursive: true, force: true })
  })
  const list = await w.invoke('profiles', { op: 'list' })
  assert.equal(list.revision, 7)
  assert.equal(list.groups.length, names.length)
  assert.equal(list.groups[2].active, 'custom-2')
  const providers = await w.invoke('catalog')
  assert.equal(providers[1].default, 'm1')
  assert.ok(providers[6].installed)
  assert.ok(!providers[3].installed)
})

test('learned option values stay scoped and omit relay credentials', async () => {
  const index = names.indexOf('Antigravity')
  const config = definitions.map(() => ({ exe: '' }))
  const model = {
    id: 'model',
    currentValue: 'synthetic',
    options: [{ value: 'synthetic' }, { value: 'secret-only' }]
  }
  const level = { category: 'thought_level', options: [{ value: 'high' }] }
  config[index].exe = 'synthetic-missing'
  remember(
    { index, exe: config[index].exe, endpoint: { headers: { Authorization: 'Bearer secret-only' } } },
    {},
    [model, level]
  )
  const row = (await catalog(config))[index]
  assert.deepEqual(row.models.find((m) => m.id === 'synthetic').efforts, ['high'])
  assert.ok(!row.models.some((m) => m.id === 'secret-only'))
  config[index].profileId = 'other'
  assert.ok(!(await catalog(config))[index].models.some((m) => m.id === 'synthetic'))
})
