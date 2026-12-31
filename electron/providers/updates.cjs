const { spawn, execFile } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { names } = require('./registry.cjs')

/**
 * Finds out how each CLI was installed, which version that installer offers and runs its update.
 * Adapted from H3 Code (MIT, see H3-LICENSE.txt): maintenanceResolver.ts, providerMaintenanceRunner.ts,
 * ClaudeMaintenance.ts and CodexDriver.ts.
 */

const hour = 3600000
const slashed = (file) => file.replaceAll('\\', '/')
const semver = /^\d+\.\d+\.\d+[\w.+-]*$/

async function page(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw Error('HTTP ' + response.status)
  return (await response.text()).trim()
}
const published = async (pkg) =>
  JSON.parse(await page('https://registry.npmjs.org/' + encodeURIComponent(pkg) + '/latest')).version

/** `claude update` follows the channel of its settings. */
async function claudeRelease() {
  let channel
  try {
    const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
    channel = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8')).autoUpdatesChannel
  } catch {}
  return page(
    'https://downloads.claude.ai/claude-code-releases/' + (channel === 'stable' ? channel : 'latest')
  )
}
async function codexRelease() {
  const release = JSON.parse(await page('https://releases.openai.com/codex/channels/latest'))
  return /^rust-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1]
}

/** `native` is an install that updates itself. Other CLIs have no known source of versions. */
const tools = {
  Codex: {
    packages: ['@openai/codex'],
    native: /^(.*)\/packages\/standalone\//i,
    args: ['update'],
    env: (home) => ({ CODEX_HOME: path.normalize(home) }),
    latest: codexRelease
  },
  Claude: {
    packages: ['@anthropic-ai/claude-code'],
    native: /\/\.local\/(?:bin\/claude\.exe$|share\/claude\/)/i,
    args: ['update'],
    latest: claudeRelease
  },
  OpenCode: { packages: ['@opencode/cli', 'opencode-ai'], manual: 'opencode upgrade' },
  Grok: {
    packages: ['@xai-official/grok'],
    native: /\/\.grok\/bin\/grok(?:\.exe)?$/i,
    args: ['update'],
    latest: () => published('@xai-official/grok')
  },
  Fx: {
    packages: [],
    native: /\/fx(?:\.exe)?$/i,
    args: ['upgrade'],
    latest: async () => (await page('https://releases.fx.sh/latest.txt')).replace(/^v/, '')
  },
  Pi: { packages: ['@earendil-works/pi-coding-agent'], flags: ['--ignore-scripts'] }
}

/** hwork may itself run inside npm or Electron, whose variables would redirect an installer. */
function cleanEnv(extra) {
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (
      /^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|HWORK_SAMPLE_DIR|INIT_CWD|npm_(?:package|lifecycle|command|execpath|node_execpath)\w*|npm_config_(?:\w+_)?prefix)$/i.test(
        key
      )
    )
      delete env[key]
  return Object.assign(env, extra)
}

/** The npm of the same prefix comes first. It runs without `npm.cmd`, which would need a shell. */
function npmRunner(prefix) {
  const windows = process.platform === 'win32'
  const own = windows ? prefix : path.join(prefix, 'bin')
  const dirs = [own, ...(process.env.PATH || '').split(path.delimiter)].filter((dir) =>
    path.isAbsolute(dir)
  )
  if (windows && process.env.ProgramFiles) dirs.push(path.join(process.env.ProgramFiles, 'nodejs'))
  const script = path.join('node_modules', 'npm', 'bin', 'npm-cli.js')
  const from = dirs.find((dir) => fs.existsSync(path.join(dir, windows ? '' : '../lib', script)))
  if (!from) return
  const node = [from, ...dirs]
    .map((dir) => path.join(dir, windows ? 'node.exe' : 'node'))
    .find((file) => fs.existsSync(file))
  const cli = path.join(from, windows ? '' : '../lib', script)
  return (args) => ({
    file: node || process.execPath,
    args: [cli, ...args],
    env: cleanEnv(
      node
        ? { PATH: path.dirname(node) + path.delimiter + (process.env.PATH || '') }
        : { ELECTRON_RUN_AS_NODE: '1' }
    )
  })
}

/** Global installs keep a launcher beside `node_modules`. The packages of a project do not. */
function npmPrefix(file, pkg, binary) {
  const at = file.toLowerCase().indexOf('/node_modules/' + pkg.toLowerCase() + '/')
  if (at < 0 || file.slice(0, at).includes('/node_modules')) return
  const root = file.slice(0, at)
  const windows = process.platform === 'win32'
  if (!windows && !root.endsWith('/lib')) return
  const prefix = path.normalize(windows ? root : root.slice(0, -4) || '/')
  const launcher = windows ? path.join(prefix, binary + '.cmd') : path.join(prefix, 'bin', binary)
  return fs.existsSync(launcher) ? prefix : undefined
}

function capture({ file, args, env }) {
  return new Promise((resolve) =>
    execFile(
      file,
      args,
      { env, cwd: os.homedir(), windowsHide: true, timeout: 60000, maxBuffer: 1000000 },
      (_, stdout) => resolve(stdout)
    )
  )
}

/** Unlike the registry, `npm outdated` respects the registry, proxy and minimum age the user set. */
async function npmLatest(npm, prefix, pkg, current) {
  // An empty object means that nothing newer can be installed. No output is a failure.
  const out = JSON.parse(await capture(npm(['outdated', '-g', '--prefix', prefix, '--json', pkg])))
  if (out.error) throw Error('npm could not reach its registry.')
  return out[pkg] ? [out[pkg]].flat()[0].latest : current
}

const quote = (word) => (/^[\w./:\\@=-]+$/.test(word) ? word : "'" + word.replaceAll("'", "''") + "'")

/** How to update this executable. Without `run` the person has to do it, with `command` if known. */
function plan(index, exe, binary) {
  const tool = tools[names[index]]
  if (!tool || !exe) return null
  const file = slashed(exe)
  const lower = file.toLowerCase()
  const pkg = tool.packages.find((name) => lower.includes('/node_modules/' + name + '/'))
  const prefix = pkg && npmPrefix(file, pkg, binary)
  if (prefix) {
    const npm = npmRunner(prefix)
    // npm 12 asks before it runs install scripts, which place the native binary.
    const flags = tool.flags ?? ['--allow-scripts=' + pkg]
    const args = ['install', '-g', '--prefix', prefix, ...flags, pkg + '@latest']
    return {
      command: ['npm', ...args].map(quote).join(' '),
      run: npm?.(args),
      latest: npm ? (current) => npmLatest(npm, prefix, pkg, current) : () => published(pkg)
    }
  }
  const latest = tool.packages.length ? () => published(tool.packages[0]) : tool.latest
  if (lower.includes('/node_modules/')) return { latest: () => published(pkg ?? tool.packages[0]) }
  if (/\/winget\/|\/chocolatey\//.test(lower))
    return {
      latest,
      command:
        names[index] !== 'Claude'
          ? undefined
          : lower.includes('/winget/')
            ? 'winget upgrade Anthropic.ClaudeCode'
            : 'choco upgrade claude-code'
    }
  const manager = [
    [/\/\.bun\/bin\//, 'bun', ['install', '-g', tool.packages[0] + '@latest']],
    [/\/\.?vite-plus\/bin\//, 'vp', ['install', '-g', tool.packages[0]]]
  ].find(([pattern]) => tool.packages.length && pattern.test(lower))
  if (manager) {
    const [, name, args] = manager
    const own = path.join(path.dirname(exe), name + path.extname(exe))
    return {
      latest,
      command: [name, ...args].join(' '),
      run: fs.existsSync(own) ? { file: own, args, env: cleanEnv() } : undefined
    }
  }
  const native = tool.native?.exec(file)
  if (native)
    return {
      latest: tool.latest,
      command: [binary, ...tool.args].join(' '),
      run: { file: exe, args: tool.args, env: cleanEnv(tool.env?.(native[1])) }
    }
  return { latest, command: tool.manual }
}

/**
 * Never stopped: a killed installer leaves the CLI half replaced. It writes to a file instead of a
 * pipe, so it can also finish after hwork closes.
 */
function install({ file, args, env }, log) {
  const output = fs.openSync(log, 'w')
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      env,
      cwd: os.homedir(),
      windowsHide: true,
      shell: false,
      stdio: ['ignore', output, output]
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, output: fs.readFileSync(log, 'utf8').slice(-10000) }))
  }).finally(() => {
    fs.closeSync(output)
    fs.rmSync(log, { force: true })
  })
}

/** A release is newer than its own prereleases. */
function behind(current, latest) {
  const [a, b] = [current, latest].map((v) => v.split(/[-+]/)[0].split('.').map(Number))
  const at = [0, 1, 2].find((i) => a[i] !== b[i])
  return at === undefined ? current.includes('-') && !latest.includes('-') : a[at] < b[at]
}

function reason(name, { code, output }) {
  if (/\b(?:EBUSY|EPERM|EACCES|ETXTBSY)\b|being used by another process|access is denied/i.test(output))
    return `The files of ${name} could not be replaced. Close other programs that use it and try again.`
  const lines = require('node:util')
    .stripVTControlCharacters(output)
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean)
  const line = lines.findLast((x) => /error|fail/i.test(x) && !/complete log/i.test(x)) ?? lines.at(-1)
  const safe = line
    ?.replace(/:\/\/[^/\s]*@/g, '://')
    .replace(/((?:token|password|_auth)\w*["']?\s*[=:]\s*)\S+/gi, '$1[hidden]')
    .slice(0, 300)
  return `The update stopped with code ${code}.` + (safe ? ' ' + safe : '')
}

/**
 * `running` counts the replies of a provider, `release` closes its idle sessions and `refresh` reads
 * its version again. `system` is replaced by the demo and the tests.
 */
function createUpdates({
  root,
  catalog,
  refresh,
  running,
  release,
  enabled,
  changed,
  system = { plan, install },
  pause = 500
}) {
  const rows = new Map()
  const states = new Map()
  const gates = new Map()
  let checking, checkedAt, closed
  /** Two installers could change the same npm folder, so they take turns. */
  let installing = false

  const view = () => ({
    enabled: enabled(),
    checking: !!checking,
    rows: [...rows.values()].map(({ plan, ...row }) => ({
      ...row,
      command: plan.command,
      canUpdate: !!plan.run,
      state: states.get(row.provider) ?? null
    }))
  })
  const publish = () => closed || changed(view())
  function set(provider, state) {
    if (state) states.set(provider, state)
    else states.delete(provider)
    publish()
  }

  async function inspect(item) {
    const { binary } = require('./registry.cjs').definitions[item.index]
    const found = item.installed && item.version && system.plan(item.index, item.path, binary)
    if (!found?.latest) return rows.delete(item.index)
    const current = found.current ?? item.version
    const latest = await Promise.resolve(found.latest(current)).catch(() => null)
    const known = typeof latest === 'string' && semver.test(latest)
    rows.set(item.index, {
      provider: item.index,
      current,
      latest: known ? latest : null,
      behind: known && behind(current, latest),
      plan: found
    })
  }
  async function look() {
    // Installers run one after the other to keep the memory peak low.
    for (const item of await catalog(true)) if (!states.get(item.index)?.active) await inspect(item)
    checkedAt = Date.now()
  }
  const stale = () =>
    !checkedAt ||
    Date.now() - checkedAt > ([...rows.values()].some((row) => !row.latest) ? hour / 6 : hour)
  async function check(force) {
    if (enabled() && (force || stale())) {
      checking ??= look().finally(() => {
        checking = null
        publish()
      })
      if (force) publish()
      await checking
    }
    return view()
  }

  async function update(provider, state) {
    const name = names[provider]
    const row = rows.get(provider)
    let open
    try {
      while (!closed && !state.cancelled && (running(provider) || installing)) {
        const replies = running(provider)
        const phase = replies ? 'waiting' : 'queued'
        if (state.phase !== phase || state.replies !== replies) {
          Object.assign(state, { phase, replies })
          publish()
        }
        await new Promise((resolve) => setTimeout(resolve, pause))
      }
      if (closed || state.cancelled) return
      // From here on new replies wait, because Windows cannot replace a program that is running.
      installing = true
      gates.set(provider, new Promise((resolve) => (open = resolve)))
      release(provider)
      Object.assign(state, { phase: 'installing', replies: 0 })
      publish()
      const result = await system.install(
        row.plan.run,
        path.join(root, 'provider-update-' + provider + '.log')
      )
      if (closed) return
      if (result.code !== 0) throw Error(reason(name, result))
      const item = (await refresh(provider))[provider]
      const wanted = row.latest
      await inspect(item)
      const now = rows.get(provider)
      if (!now) throw Error(`The update finished, but ${name} no longer answers. Install it again.`)
      if (behind(now.current, wanted))
        throw Error(`The update finished, but ${name} still reports ${now.current}.`)
      set(provider, { phase: 'done', active: false })
    } catch (error) {
      set(provider, { phase: 'failed', active: false, error: error.message })
    } finally {
      if (open) {
        installing = false
        gates.delete(provider)
        open()
      }
    }
  }

  async function invoke(p = {}) {
    if (p.op === 'list') return view()
    if (p.op === 'check') return check(p.force === true)
    const row = rows.get(p.provider)
    const state = states.get(p.provider)
    if (p.op === 'start') {
      if (!row?.behind) throw Error('This provider has no update. Check again.')
      if (!row.plan.run)
        throw Error('hwork cannot update this install. Use the tool that installed it.')
      if (state?.active) throw Error('This update is already running.')
      const next = { phase: 'queued', active: true }
      set(p.provider, next)
      void update(p.provider, next)
      return view()
    }
    if (p.op === 'cancel') {
      if (!state?.active || state.phase === 'installing')
        throw Error('The installation has started and has to finish.')
      state.cancelled = true
      set(p.provider, null)
      return view()
    }
    throw Error('Unknown update action.')
  }
  return {
    invoke,
    publish,
    /** Pending while the CLI of this provider is being replaced. */
    gate: (provider) => gates.get(provider),
    close: () => (closed = true)
  }
}
module.exports = { createUpdates, plan, behind }
