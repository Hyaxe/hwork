const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { verifySession, validId } = require('./sessions.cjs')

const { names, definitions } = require('./providers/registry.cjs')

/** Places where installers put each CLI. An app opened from an icon does not get a shell's PATH. */
function folders(index) {
  const { PATH = '', APPDATA, FNM_DIR } = process.env
  const roots = [...PATH.split(path.delimiter), path.join(os.homedir(), '.local', 'bin')]
  if (process.platform === 'win32' && APPDATA)
    roots.push(
      path.join(APPDATA, 'npm'),
      path.join(FNM_DIR || path.join(APPDATA, 'fnm'), 'aliases', 'default')
    )
  if (definitions[index].binary === 'grok')
    roots.push(path.join(process.env.GROK_HOME || path.join(os.homedir(), '.grok'), 'bin'))
  const target = (process.arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc'
  const native = 'codex-win32-' + process.arch
  return [...new Set(roots)]
    .filter((dir) => path.isAbsolute(dir) && !dir.startsWith('\\\\'))
    .flatMap((dir) => {
      const modules = path.join(dir, 'node_modules')
      if (process.platform !== 'win32' || index > 2) return [{ dir }]
      if (index === 1) {
        const root = path.join(modules, '@anthropic-ai', 'claude-code')
        return [{ dir: path.join(root, 'bin'), root }, { dir }]
      }
      if (index === 2) {
        const root = path.join(modules, '@opencode', 'cli')
        return [{ dir: path.join(root, 'bin'), root }, { dir }]
      }
      const base = path.join(modules, '@openai', 'codex')
      return [
        path.join(base, 'node_modules', '@openai', native),
        path.join(modules, '@openai', native),
        base
      ]
        .flatMap((root) =>
          ['bin', 'codex'].map((bin) => ({ dir: path.join(root, 'vendor', target, bin), root }))
        )
        .concat({ dir })
    })
}

/** Every install of a CLI on this computer, in PATH order. */
function installs(index) {
  const binary = definitions[index]?.binary
  if (!binary) return []
  const name = binary + (process.platform === 'win32' ? '.exe' : '')
  const found = new Map()
  for (const { dir, root } of folders(index)) {
    try {
      const file = path.join(dir, name)
      if (fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
        const exe = fs.realpathSync(file)
        if (!found.has(exe)) found.set(exe, { exe, root })
      }
      const pkg = definitions[index].npm
      if (process.platform !== 'win32' || !pkg) continue
      const base = path.join(dir, 'node_modules', pkg)
      const manifest = path.join(base, 'package.json')
      if (!fs.existsSync(manifest)) continue
      const metadata = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      const entry = typeof metadata.bin === 'string' ? metadata.bin : metadata.bin?.[binary]
      if (metadata.name !== pkg || !entry || !/\.(?:[cm]?js|exe)$/i.test(entry)) continue
      const exe = fs.realpathSync(path.resolve(base, entry))
      if (exe.startsWith(fs.realpathSync(base) + path.sep) && fs.statSync(exe).isFile())
        found.set(exe, { exe, root: base })
    } catch {}
  }
  return [...found.values()]
}

function invocation(exe, args, env = { ...process.env }) {
  if (process.platform === 'win32' && /\.[cm]?js$/i.test(exe)) {
    delete env.NODE_OPTIONS
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
    return { command: process.execPath, args: [exe, ...args], env }
  }
  return { command: exe, args, env }
}

function versionOf({ exe, root }) {
  const parse = (text) =>
    text
      .match(/(\d+)\.(\d+)\.(\d+)/)
      ?.slice(1)
      .map(Number)
  try {
    if (root) return parse(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version)
  } catch {}
  try {
    return parse(
      execFileSync(exe, ['--version'], {
        cwd: os.homedir(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
        windowsHide: true
      })
    )
  } catch {}
}

function newer(a = [], b = []) {
  const at = [0, 1, 2].find((i) => (a[i] ?? -1) !== (b[i] ?? -1))
  return at !== undefined && (a[at] ?? -1) > (b[at] ?? -1)
}

const newest = new Map()

/** The newest install. An old copy earlier in PATH can reject models that the current one runs. */
function discover(index, refresh = false) {
  if (!refresh && newest.has(index)) return newest.get(index)
  const [first, ...rest] = installs(index)
  let best = first
  if (rest.length) {
    let version = versionOf(first)
    for (const item of rest) {
      const other = versionOf(item)
      if (newer(other, version)) [best, version] = [item, other]
    }
  }
  newest.set(index, best?.exe || '')
  return newest.get(index)
}

/** Follows CLI updates for a path hwork found by itself. A file the user chose stays as it is. */
function resolve(index, exe, pinned) {
  if (!exe || pinned) return exe
  try {
    const real = fs.realpathSync(exe)
    if (!installs(index).some((item) => item.exe === real)) return exe
  } catch {}
  return discover(index) || exe
}

function argsFor(index, model, write, session) {
  if (index > 2) throw Error('This provider requires a persistent session.')
  const modelArgs = model ? ['--model', model] : []
  const resume = session?.resume
  if (resume != null && !validId(index, resume)) throw new Error('Invalid provider session ID.')
  if (index === 0)
    return [
      'exec',
      '--sandbox',
      write ? 'workspace-write' : 'read-only',
      ...(resume ? ['resume'] : []),
      '--json',
      ...(session ? [] : ['--ephemeral']),
      '--skip-git-repo-check',
      ...modelArgs,
      ...(resume ? [resume] : []),
      '-'
    ]
  if (index === 1)
    return [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      write ? 'acceptEdits' : 'plan',
      ...(resume ? ['--resume', resume] : []),
      ...modelArgs
    ]
  return ['run', '--format', 'json', ...(resume ? ['--session', resume] : []), ...modelArgs]
}

function decode(index, e) {
  if (e.type === 'error' || e.type === 'turn.failed' || e.is_error)
    return {
      failure: String(e.error?.message || e.message || e.result || 'Provider reported an error').slice(
        0,
        600
      )
    }
  if (index === 0) {
    if (e.type === 'item.completed' && e.item?.type === 'agent_message')
      return { delta: e.item.text + '\n' }
    if (e.type === 'turn.completed') return { usage: e.usage }
    if (e.type === 'item.started') return { step: e.item.type.replaceAll('_', ' ') }
  } else if (index === 1) {
    const event = e.event
    if (event?.delta?.type === 'text_delta') return { delta: event.delta.text }
    if (event?.content_block?.type === 'tool_use') return { step: event.content_block.name }
    if (e.type === 'result') return { fallback: e.result, usage: e.usage }
  } else {
    if (e.type === 'text') return { delta: e.part?.text || '' }
    if (e.type === 'tool_use') return { step: e.part?.tool }
    if (e.type === 'step_finish') return { usage: e.part?.tokens }
  }
}

function nativeStream(session, options) {
  const claim = verifySession(session, options)
  const { index, resume } = session
  let id
  let started = false
  let completed = false
  function accept(event) {
    const value = index === 0 ? event.thread_id : index === 1 ? event.session_id : event.sessionID
    if (value != null) {
      if (!validId(index, value) || (id && id !== value) || (resume && resume !== value))
        throw new Error()
      if (!id) {
        if (!claim(value)) throw new Error()
        id = value
      }
    }
    if (!id) return false
    if (index === 0) {
      if (event.type === 'turn.started') {
        if (started) throw new Error()
        started = true
      }
      if (!started || completed) return false
      completed = event.type === 'turn.completed'
    } else if (index === 1) {
      if (event.type === 'system' && event.subtype === 'init') started = true
      if (!started || completed) return false
      completed = event.type === 'result'
    } else {
      if (event.type === 'step_start') {
        started = true
        completed = false
      }
      if (!started || completed) return false
      completed = event.type === 'step_finish' && event.part?.reason === 'stop'
    }
    return true
  }
  return { accept, completedId: () => (completed ? id : null) }
}

function run(options, onUpdate, launch = spawn) {
  const { index, exe, model, write, folder, prompt, session } = options
  const tracker = require('./analytics.cjs').createMeter(index, model)
  const stream = session ? nativeStream(session, options) : null
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.HWORK_SAMPLE_DIR
  if (index === 2)
    env.OPENCODE_PERMISSION = JSON.stringify(
      write
        ? { external_directory: 'deny', bash: 'deny' }
        : {
            '*': 'deny',
            read: 'allow',
            glob: 'allow',
            grep: 'allow',
            list: 'allow',
            external_directory: 'deny'
          }
    )
  const { args, stdin } = require('./attachments.cjs').prepareInput(
    options,
    argsFor(index, model, write, session)
  )
  const child = launch(exe, args, {
    cwd: folder,
    windowsHide: true,
    shell: false,
    env,
    stdio: 'pipe'
  })
  let text = '',
    buffer = '',
    error = '',
    step = 'Starting',
    tokens = 0,
    cancelled = false,
    failed = '',
    size = 0
  function stop() {
    if (!child.pid || child.exitCode !== null) return
    if (process.platform === 'win32') {
      const kill = spawn(
        path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore' }
      )
      kill.on('error', () => child.kill())
    } else child.kill()
  }
  function line(raw) {
    if (!raw.trim() || failed || cancelled) return
    let event
    try {
      event = JSON.parse(raw)
    } catch {
      return
    }
    if (!event || typeof event.type !== 'string') return
    let update
    try {
      update = decode(index, event)
      if (stream && !stream.accept(event) && !update?.failure) return
    } catch {
      if (stream) {
        text = ''
        failed = 'Provider session mismatch. Start a fresh session.'
        stop()
      }
      return
    }
    tracker.observe(event, update?.usage)
    if (!update) return
    if (update.failure) {
      failed = stream
        ? 'Provider rejected the native turn. Check CLI access and start a fresh session.'
        : update.failure
    }
    if (typeof update.delta === 'string') text += update.delta
    if (!text && typeof update.fallback === 'string') text = update.fallback
    if (typeof update.step === 'string') step = update.step
    tokens = tracker.total()
    onUpdate({ text, step, tokens })
  }
  const finished = new Promise((resolve) => {
    child.on('error', () => {
      failed = 'Unable to start provider. Check the executable and project folder.'
    })
    child.stdin.on('error', () => {})
    child.stdin.end(stdin)
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      error = (error + chunk).slice(-1600)
    })
    child.stdout.setEncoding('utf8').on('data', (chunk) => {
      size += chunk.length
      if (size > 16_000_000 || text.length > 500000) {
        if (!failed) {
          failed = 'Provider output limit exceeded.'
          stop()
        }
        return
      }
      const lines = (buffer + chunk).split('\n')
      buffer = lines.pop()
      for (const item of lines) line(item)
    })
    child.once('close', (code) => {
      line(buffer)
      const sessionId = stream?.completedId()
      if (stream && !sessionId && !failed && !cancelled && code === 0) {
        failed = 'Provider did not confirm the session and completed turn. Start a fresh session.'
      }
      if (!cancelled && !failed && (code !== 0 || !text.trim())) {
        failed = /auth|sign in|log in|login|api.key/i.test(error)
          ? 'Sign in using the provider CLI first.'
          : 'Provider exited without a usable response (exit ' +
            code +
            '). Check the CLI configuration.'
      }
      resolve({
        ...(sessionId && !cancelled && !failed ? { sessionId } : {}),
        text: text.trim(),
        tokens,
        step: cancelled ? 'Stopped' : failed ? 'Failed' : 'Done',
        error: cancelled ? '' : failed
      })
    })
  })
  return {
    finished,
    metrics: tracker.snapshot,
    cancel() {
      cancelled = true
      stop()
    }
  }
}
module.exports = { invocation, names, discover, resolve, run, decode, argsFor }
