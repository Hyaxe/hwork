import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const fake = String.raw`
const id='94a31650-906a-41b1-89dc-f52563074383'
const sessionId='ses_abcdefgh123456'
const send=value=>process.stdout.write(JSON.stringify(value)+'\n')
const event=(method,params)=>send({method,params})
const acp=update=>event('session/update',{sessionId,update})
const claude=value=>send({session_id:id,...value})
let turn=0,pending
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
const v=JSON.parse(line),p=v.params
const reply=result=>send({id:v.id,result})
event('unknown/newerEvent',{})
switch(v.method){
case 'initialize':return reply({agentCapabilities:{loadSession:true}})
case 'thread/start':case 'thread/resume':
if(p.config.mcp_servers.hwork.http_headers.Authorization!=='Bearer fake'||p.approvalPolicy!=='untrusted')process.exit(2)
return reply({thread:{id}})
case 'turn/start':
turn++
reply({turn:{id:String(turn)}})
event('item/started',{item:{id:'cmd',type:'commandExecution',command:'npm test',cwd:'.'}})
event('item/commandExecution/outputDelta',{itemId:'cmd',delta:'12 passing'})
event('item/completed',{item:{id:'cmd',type:'commandExecution',command:'npm test',exitCode:0}})
event('item/completed',{item:{id:'edit',type:'fileChange',changes:[{path:'x',kind:{type:'update'},diff:'-old\n+new'}]}})
send({method:'item/commandExecution/requestApproval',id:94,params:{command:'npm test'}})
return
case 'session/new':
if(p.mcpServers[0].headers[0].value!=='Bearer fake')process.exit(2)
return reply({sessionId})
case 'session/prompt':
pending=v.id
acp({sessionUpdate:'tool_call',toolCallId:'cmd',kind:'execute',title:'npm test',status:'in_progress'})
acp({sessionUpdate:'tool_call_update',toolCallId:'cmd',status:'completed',content:[{type:'content',content:{type:'text',text:'12 passing'}}]})
acp({sessionUpdate:'tool_call',toolCallId:'edit',kind:'edit',status:'completed',content:[{type:'diff',path:'x',oldText:'old',newText:'new'}]})
send({id:95,method:'session/request_permission',params:{sessionId,toolCall:{title:'Run'},options:[{kind:'allow_once',optionId:'once',name:'Allow once'}]}})
return
}
if(v.id===94&&v.result.decision==='accept'){
event('item/agentMessage/delta',{itemId:'m',delta:'hello'})
event('thread/tokenUsage/updated',{tokenUsage:{last:{inputTokens:5,outputTokens:3}}})
return event('turn/completed',{turn:{id:String(turn),status:'completed'}})
}
if(v.id===95&&v.result.outcome.optionId==='once'){
acp({sessionUpdate:'agent_message_chunk',content:{text:'hello'}})
return send({id:pending,result:{stopReason:'end_turn',usage:{inputTokens:5,outputTokens:3}}})
}
if(v.type==='user'){
claude({type:'system',subtype:'init'})
claude({type:'assistant',message:{id:'m',content:[{type:'tool_use',id:'cmd',name:'Bash',input:{command:'npm test'}},{type:'tool_use',id:'edit',name:'Edit',input:{file_path:'x',old_string:'old',new_string:'new'}}]}})
claude({type:'user',message:{content:[{type:'tool_result',tool_use_id:'cmd',content:'12 passing'}]}})
return claude({type:'control_request',request_id:'permission',request:{subtype:'can_use_tool',tool_name:'Bash',input:{command:'npm test'}}})
}
if(v.type==='control_response'&&v.response.response.behavior==='allow'){
claude({type:'stream_event',event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'hello'}}})
return claude({type:'result',subtype:'success',result:'hello',usage:{input_tokens:5,output_tokens:3}})
}
process.exitCode=1
})
`
for (const [index, name] of ['codex', 'claude', 'opencode'].entries()) {
  test(
    name + ' maintains one stdio process, answers inline and maps diffs, output and text',
    { timeout: 10000 },
    async (t) => {
      const events = []
      let child, resolve
      const endpoint = { url: 'http://127.0.0.1:12345/mcp', headers: { Authorization: 'Bearer fake' } }
      const driver = require('../electron/providers/' + name + '.cjs').start(
        {
          index,
          folder: process.cwd(),
          endpoint,
          access: 'ask',
          launch(_, args, options) {
            assert.equal(child, undefined)
            if (index === 1) {
              assert.ok(args.includes('stdio'))
              assert.doesNotMatch(args.join(' '), /Bearer fake/)
              assert.equal(options.env.HWORK_MCP_HEADER_0, 'Bearer fake')
              assert.match(args.join(' '), /HWORK_MCP_HEADER_0/)
            }
            child = spawn(process.execPath, ['-e', fake], options)
            return child
          }
        },
        (e) => {
          events.push(e)
          if (e.event === 'request') driver.respond(e.request.id, { option: 'once' })
          if (e.event === 'complete') resolve(e)
        }
      )
      t.after(async () => {
        const exited = child.exitCode == null ? once(child, 'close') : null
        driver.close()
        await exited
      })
      for (let n = 0; n < 2; n++) {
        events.length = 0
        const done = new Promise((r) => (resolve = r))
        await driver.send({ prompt: 'synthetic' })
        assert.notEqual((await done).step, 'Failed')
        assert.ok(events.some((e) => e.event === 'request'))
        assert.ok(events.some((e) => e.event === 'usage'))
        assert.ok(events.some((e) => e.event === 'delta' && e.text === 'hello'))
        assert.ok(events.some((e) => e.item?.output === '12 passing' || e.text === '12 passing'))
        assert.ok(events.some((e) => e.item?.files?.[0].added === 1))
      }
    }
  )
}

const { reason } = require('../electron/providers/errors.cjs')

test('provider errors are unwrapped into the sentence the provider wrote', () => {
  const nested = JSON.stringify({
    type: 'error',
    status: 400,
    error: { message: "The 'sample' model is not supported when using Codex with this account." }
  })
  assert.match(
    reason({ message: nested }, 'x'),
    /^The 'sample' model is not supported .* Choose another/
  )
  assert.equal(reason('API Error: 500 {"error":{"message":"Overloaded"}}', 'x'), 'Overloaded')
  assert.equal(reason('Use {braces} freely\n\tplease', 'x'), 'Use {braces} freely please')
  assert.equal(reason(null, 'fallback'), 'fallback')
  assert.equal(reason({ message: '' }, 'fallback'), 'fallback')
  assert.equal(reason('a'.repeat(5000), 'x').length, 600)
})

const failing = String.raw`
const send=value=>process.stdout.write(JSON.stringify(value)+'\n')
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
const v=JSON.parse(line)
if(v.method==='initialize')send({id:v.id,result:{}})
if(v.method==='thread/start')send({id:v.id,result:{thread:{id:'94a31650-906a-41b1-89dc-f52563074383'}}})
if(v.method==='turn/start'){
send({id:v.id,result:{turn:{id:'1'}}})
send({method:'error',params:{turnId:'1',willRetry:true,error:{message:'Reconnecting'}}})
send({method:'error',params:{turnId:'1',willRetry:false,error:{message:'Limit reached for synthetic-token'}}})
send({method:'turn/completed',params:{turn:{id:'1',status:'failed'}}})
}
if(v.type==='user')send({type:'result',subtype:'success',is_error:true,result:'Your sample plan has ended.'})
})
`
for (const [name, expected] of [
  ['codex', 'Limit reached for synthetic-token'],
  ['claude', 'Your sample plan has ended.']
])
  test(name + ' reports why a turn failed', { timeout: 10000 }, async (t) => {
    let child
    const result = await new Promise((resolve) => {
      const driver = require('../electron/providers/' + name + '.cjs').start(
        {
          index: name === 'codex' ? 0 : 1,
          folder: process.cwd(),
          access: 'ask',
          launch: (_, args, options) => (child = spawn(process.execPath, ['-e', failing], options))
        },
        (e) => e.event === 'complete' && resolve(e)
      )
      t.after(async () => {
        const exited = child.exitCode == null ? once(child, 'close') : null
        driver.close()
        await exited
      })
      driver.send({ prompt: 'synthetic' })
    })
    assert.equal(result.step, 'Failed')
    assert.equal(result.error, expected)
  })
