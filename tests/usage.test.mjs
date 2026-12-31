import assert from 'node:assert/strict'
import { test } from 'node:test'
import childProcess from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import probe from '../electron/usage.cjs'

const fixture = String.raw`
 const input=require('node:readline').createInterface({input:process.stdin})
 const reply=value=>process.stdout.write(JSON.stringify(value)+'\r\n')
 let step=0
 input.on('line',line=>{
   const event=JSON.parse(line)
   if(!step && event.method==='initialize' && event.id===1 && event.params.clientInfo.name==='hwork'){
     reply({id:1,result:{userAgent:'synthetic'}})
     step++
   }else if(step===1&&event.method==='initialized'&&!event.id)step++
   else if(step===2&&event.method==='account/rateLimits/read'&&event.id===2&&event.params===null){
     reply({method:'notification',params:{email:'private'}})
     reply({id:999,error:{message:'ignore'}})
     const mode=process.argv[1]
     if(mode==='malformed')return process.stdout.write('private\n')
     if(mode==='oversize')return process.stdout.write('x'.repeat(300000))
     if(mode==='closed')return process.exit(0)
     if(mode==='error')return reply({id:2,error:{message:'private'}})
     const value=JSON.stringify({id:2,result:JSON.parse(mode)})+'\n'
     process.stdout.write(value.slice(0,6))
     setTimeout(()=>process.stdout.write(value.slice(6)),5)
     step++
   }else process.exit(1)
 })
`

function synthetic(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-usage-'))
  const spawn = childProcess.spawn
  let mode, processHandle
  t.mock.method(childProcess, 'spawn', (exe, args, options) => {
    assert.equal(exe, process.execPath)
    assert.deepEqual(args, ['app-server'])
    assert.equal(options.shell, false)
    assert.equal(options.windowsHide, true)
    assert.equal(options.stdio[2], 'ignore')
    const env = { USERPROFILE: home, HOME: home, CODEX_HOME: home }
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot
    processHandle = spawn(process.execPath, ['-e', fixture, mode], { ...options, cwd: home, env })
    return processHandle
  })
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  return async (value) => {
    mode = typeof value === 'string' ? value : JSON.stringify(value)
    const pending = probe.readUsage(process.execPath)
    const closed = once(processHandle, 'close')
    try {
      return await pending
    } finally {
      await closed
    }
  }
}

test('Only main Codex limits reach the renderer', async (t) => {
  const read = synthetic(t)
  const primary = { usedPercent: 0, resetsAt: 2000000000, windowDurationMins: 300 }
  const secondary = { usedPercent: 89.5, resetsAt: 2000001000, windowDurationMins: 10080 }
  assert.deepEqual(
    await read({
      rateLimits: { limitId: 'other', primary },
      rateLimitsByLimitId: { codex: { primary, secondary, planType: 'private', credits: 'private' } }
    }),
    {
      windows: [
        { label: '5h', used: 0, reset: 2000000000000, minutes: 300 },
        { label: 'Week', used: 89.5, reset: 2000001000000, minutes: 10080 }
      ],
      plan: '',
      resets: 0,
      expires: 0
    }
  )
  assert.deepEqual(
    await read({
      rateLimits: {
        planType: 'free',
        primary: { ...primary, windowDurationMins: null },
        individualLimit: { remainingPercent: 30, resetsAt: 2000000000 }
      },
      rateLimitResetCredits: {
        availableCount: 2,
        credits: [
          { status: 'available', expiresAt: 2000000500, id: 'private' },
          { status: 'used', expiresAt: 1 }
        ]
      }
    }),
    {
      windows: [
        { label: 'Month', used: 0, reset: 2000000000000, minutes: 43200 },
        { label: 'Monthly credits', used: 70, reset: 2000000000000 }
      ],
      plan: 'Free',
      resets: 2,
      expires: 2000000500000
    }
  )
})

test('Failed probes stay unavailable and never echo provider diagnostics', async (t) => {
  const read = synthetic(t)
  const error = { message: 'Codex usage is unavailable.' }
  await assert.rejects(probe.readUsage('codex'), error)
  for (const value of [
    'error',
    'oversize',
    'malformed',
    'closed',
    {},
    { rateLimits: { primary: { usedPercent: 2, resetsAt: null } } },
    { rateLimits: { limitId: 'other', primary: { usedPercent: 1, resetsAt: 2000000000 } } }
  ]) {
    await assert.rejects(read(value), error)
  }
})
