const childProcess = require('node:child_process')
const path = require('node:path')
const os = require('node:os')

const { invocation } = require('./provider.cjs')

const unavailable = { 0: 'Codex usage is unavailable.', 1: 'Claude usage is unavailable.' }

function label(minutes) {
  if (minutes === 10080) return 'Week'
  if (minutes === 43200) return 'Month'
  if (minutes % 1440 === 0) return minutes / 1440 + 'd'
  if (minutes % 60 === 0) return minutes / 60 + 'h'
  return minutes + 'm'
}

function windows(result) {
  const snapshot = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits
  if (!snapshot || (snapshot.limitId && snapshot.limitId !== 'codex')) return []
  const monthly = ['free', 'go'].includes(snapshot.planType)
  const rows = []
  for (const [window, fallback] of [
    [snapshot.primary, monthly ? 43200 : 300],
    [snapshot.secondary, 10080]
  ]) {
    if (!window) continue
    const { usedPercent: used, resetsAt } = window
    const duration = window.windowDurationMins ?? fallback
    if (!Number.isFinite(used) || used < 0 || used > 100) continue
    if (!Number.isSafeInteger(duration) || duration <= 0 || duration > 525600) continue
    if (!Number.isSafeInteger(resetsAt) || resetsAt <= 0 || resetsAt > 253402300799) continue
    rows.push({ label: label(duration), used, reset: resetsAt * 1000, minutes: duration })
  }
  const own = snapshot.individualLimit
  if (
    Number.isFinite(own?.remainingPercent) &&
    own.remainingPercent >= 0 &&
    own.remainingPercent <= 100
  )
    rows.push({
      label: 'Monthly credits',
      used: 100 - own.remainingPercent,
      reset: Number.isSafeInteger(own.resetsAt) && own.resetsAt > 0 ? own.resetsAt * 1000 : 0
    })
  return rows
}

/** Claude reports 0-100 here, unlike the 0-1 of its stream events. A window nobody used has no reset. */
function claudeWindows(result) {
  const limits = result?.rate_limits_available && result.rate_limits
  if (!limits) return []
  const rows = [
    ['5h', limits.five_hour, 300],
    ['Week', limits.seven_day, 10080]
  ]
  if (Array.isArray(limits.model_scoped))
    for (const row of limits.model_scoped)
      if (/^[\w .-]{1,40}$/.test(row?.display_name)) rows.push([row.display_name + ' week', row, 10080])
  const extra = limits.extra_usage
  if (extra?.is_enabled === true) {
    const share = (100 * extra.used_credits) / extra.monthly_limit
    rows.push(['Monthly spend', { utilization: Number.isFinite(share) ? share : extra.utilization }])
  }
  return rows.flatMap(([name, window, minutes]) => {
    const used = window?.utilization
    if (!Number.isFinite(used) || used < 0) return []
    const reset = Date.parse(window.resets_at ?? '')
    return [
      {
        label: name,
        used: Math.min(100, used),
        reset: Number.isNaN(reset) ? 0 : reset,
        ...(minutes && { minutes })
      }
    ]
  })
}

const plans = {
  free: 'Free',
  go: 'Go',
  plus: 'Plus',
  pro: 'Pro',
  prolite: 'Pro Lite',
  max: 'Max',
  team: 'Team',
  business: 'Business',
  enterprise: 'Enterprise',
  edu: 'Edu'
}
/** Only names from the list, so nothing else about the account can pass through. */
const plan = (value) =>
  plans[
    String(value ?? '')
      .toLowerCase()
      .replace(/^claude[ _-]?/, '')
  ] ?? ''

function codexAccount([, result]) {
  const snapshot = result.rateLimitsByLimitId?.codex ?? result.rateLimits
  const { availableCount, credits } = result.rateLimitResetCredits ?? {}
  const expiries = (Array.isArray(credits) ? credits : [])
    .filter((credit) => credit?.status === 'available' && Number.isSafeInteger(credit.expiresAt))
    .map((credit) => credit.expiresAt * 1000)
  return {
    plan: plan(snapshot?.planType),
    resets: Number.isSafeInteger(availableCount) && availableCount > 0 ? availableCount : 0,
    expires: expiries.length ? Math.min(...expiries) : 0
  }
}

/** Each probe is a short exchange that never sends a prompt, so it costs no tokens. */
const greeting = [
  {
    id: 1,
    method: 'initialize',
    params: { clientInfo: { name: 'hwork', title: 'hwork', version: '0.1.0' } }
  }
]
function codexAnswer(frame, step) {
  if (frame.method || frame.id !== step) return
  if (frame.error || !frame.result) throw Error()
  return frame.result
}
const probes = {
  0: {
    args: ['app-server'],
    limit: 256 * 1024,
    messages: [
      greeting,
      [{ method: 'initialized' }, { id: 2, method: 'account/rateLimits/read', params: null }]
    ],
    answer: codexAnswer,
    result: (answers) => ({ windows: windows(answers[1]), ...codexAccount(answers) })
  },
  1: {
    args: [
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      '--strict-mcp-config',
      '--setting-sources',
      '',
      '--settings',
      '{"disableAllHooks":true}',
      '--tools',
      ''
    ],
    env: {
      ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
      CLAUDE_CODE_AUTO_CONNECT_IDE: '0',
      CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: '1'
    },
    limit: 4 * 1024 * 1024,
    messages: [
      [{ type: 'control_request', request_id: '1', request: { subtype: 'initialize' } }],
      [
        {
          type: 'control_request',
          request_id: '2',
          request: { subtype: 'get_usage', skip_behaviors: true }
        }
      ]
    ],
    answer(frame, step) {
      if (frame.type !== 'control_response' || frame.response?.request_id !== String(step)) return
      if (frame.response.subtype !== 'success') throw Error()
      return frame.response.response ?? {}
    },
    result: ([hello, usage]) => ({
      windows: claudeWindows(usage),
      plan: plan(hello.account?.subscriptionType),
      resets: 0,
      expires: 0
    })
  }
}

/** Runs a CLI, sends it each group of messages once the one before is answered, and gives the answers. */
async function exchange(exe, probe, message) {
  const failure = () => new Error(message)
  if (
    typeof exe !== 'string' ||
    !path.isAbsolute(exe) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/].+\.(exe|[cm]?js)$/i.test(exe))
  )
    throw failure()
  const env = { ...process.env, ...probe.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.HWORK_SAMPLE_DIR
  delete env.NODE_OPTIONS
  const launch = invocation(exe, probe.args, env)
  return new Promise((resolve, reject) => {
    let cli
    try {
      cli = childProcess.spawn(launch.command, launch.args, {
        cwd: os.homedir(),
        windowsHide: true,
        env: launch.env,
        shell: false,
        stdio: ['pipe', 'pipe', 'ignore']
      })
    } catch {
      reject(failure())
      return
    }
    let done = false
    let buffer = ''
    let total = 0
    let frames = 0
    let step = 1
    const answers = []
    const timer = setTimeout(fail, 20000)
    function finish(complete) {
      if (done) return
      done = true
      clearTimeout(timer)
      cli.stdin.destroy()
      cli.stdout.destroy()
      cli.kill()
      if (complete) resolve(answers)
      else reject(failure())
    }
    function fail() {
      finish(false)
    }
    function send() {
      for (const message of probe.messages[step - 1]) cli.stdin.write(JSON.stringify(message) + '\n')
    }
    cli.on('error', fail)
    cli.once('close', fail)
    cli.stdin.on('error', fail)
    cli.stdout.on('error', fail)
    cli.stdout.setEncoding('utf8')
    cli.stdout.on('data', (chunk) => {
      if (done) return
      total += Buffer.byteLength(chunk)
      if (total > probe.limit) return fail()
      buffer += chunk
      let end
      while (!done && (end = buffer.indexOf('\n')) >= 0) {
        if (++frames > 256) return fail()
        const line = buffer.slice(0, end).trim()
        buffer = buffer.slice(end + 1)
        if (!line) continue
        try {
          const answer = probe.answer(JSON.parse(line), step)
          if (!answer) continue
          answers.push(answer)
          if (step === probe.messages.length) finish(true)
          else {
            step++
            send()
          }
        } catch {
          return fail()
        }
      }
    })
    send()
  })
}

/** Asks an installed CLI for the limits of the account it is signed in to. */
async function readUsage(exe, index = 0) {
  const result = probes[index].result(await exchange(exe, probes[index], unavailable[index]))
  if (!result.windows.length) throw new Error(unavailable[index])
  return result
}

const outcomes = ['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed']
/** Spends one saved reset of a Codex account. The same key again never spends a second one. */
async function redeemReset(exe, idempotencyKey) {
  const messages = [
    greeting,
    [
      { method: 'initialized' },
      { id: 2, method: 'account/rateLimitResetCredit/consume', params: { idempotencyKey } }
    ]
  ]
  const problem = 'Codex did not confirm the reset. Check the limits before you try again.'
  const [, { outcome }] = await exchange(exe, { ...probes[0], messages }, problem)
  if (!outcomes.includes(outcome)) throw new Error(problem)
  return outcome
}

module.exports = {
  readUsage,
  redeemReset,
  windows,
  claudeWindows,
  probed: Object.keys(probes).map(Number)
}
