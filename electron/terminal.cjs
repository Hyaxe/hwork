const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const outputLimit = 256 * 1024
const maxSessions = 4
const shells = {
  cmd: ['cmd.exe', ['/d']],
  powershell: [
    'WindowsPowerShell/v1.0/powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NoExit',
      '-Command',
      'if (Get-Module PSReadLine) { Set-PSReadLineOption -HistorySaveStyle SaveNothing }'
    ]
  ]
}

function available() {
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  const pf = process.env.ProgramFiles || 'C:\\Program Files'
  const dirs = (process.env.PATH || '')
    .split(path.delimiter)
    .filter((d) => path.isAbsolute(d) && !d.startsWith('\\\\'))
  const bash = [
    path.join(pf, 'Git', 'bin', 'bash.exe'),
    ...dirs
      .filter((d) => fs.existsSync(path.join(d, 'git.exe')))
      .map((d) => path.resolve(d, '../bin/bash.exe'))
  ]
  return [
    [
      'pwsh',
      'PowerShell 7',
      [path.join(pf, 'PowerShell', '7', 'pwsh.exe'), ...dirs.map((d) => path.join(d, 'pwsh.exe'))],
      shells.powershell[1]
    ],
    ['powershell', 'Windows PowerShell', [path.join(sys, shells.powershell[0])], shells.powershell[1]],
    ['cmd', 'Command Prompt', [path.join(sys, 'cmd.exe')], shells.cmd[1]],
    ['bash', 'Git Bash', bash, ['--noprofile', '--norc', '-i']]
  ]
    .map(([id, label, paths, args]) => ({
      id,
      label,
      exe: paths.find((file) => fs.existsSync(file)),
      args
    }))
    .filter((s) => s.exe)
}

function dimensions({ cols, rows }) {
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 2 ||
    cols > 500 ||
    rows < 2 ||
    rows > 240
  )
    throw new Error('Invalid terminal dimensions.')
  return { cols, rows }
}

function launch(shell, folder, size) {
  if (process.platform !== 'win32') throw new Error('Local terminals currently require Windows.')
  const { exe, args } = available().find((s) => s.id === shell)
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(ELECTRON_|HWORK_|NODE_OPTIONS$)/i.test(key))
  )
  return require('node-pty').spawn(exe, args, { ...size, cwd: folder, env })
}

function append(session, text) {
  if (!session.pty || !text) return
  session.end += text.length
  const blocks = session.blocks
  if (blocks.length && blocks.at(-1).length + text.length <= 8192) blocks[blocks.length - 1] += text
  else blocks.push(text)
  while (session.end - session.start > outputLimit) {
    const excess = session.end - session.start - outputLimit
    if (blocks[0].length > excess) {
      blocks[0] = blocks[0].slice(excess)
      session.start += excess
    } else session.start += blocks.shift().length
  }
}

function snapshot(session, offset = 0) {
  if (!session) return null
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > session.end)
    throw new Error('Invalid terminal cursor.')
  const reset = offset < session.start
  const chunks = []
  let remaining = session.end - Math.max(offset, session.start)
  for (let i = session.blocks.length - 1; i >= 0 && remaining > 0; i--) {
    const block = session.blocks[i]
    chunks.push(block.slice(-remaining))
    remaining -= block.length
  }
  return {
    id: session.id,
    shell: session.shell,
    running: !!session.pty,
    exited: !session.pty,
    title: session.title,
    exitCode: session.exitCode,
    reset,
    cursor: session.end,
    output: chunks.reverse().join('')
  }
}

function terminate(session) {
  if (!session?.pty) return
  const pty = session.pty
  pty.kill()
  session.pty = null
}

function createTerminal({ checkFolder, confirm, push = () => {}, spawn = launch }) {
  const sessions = new Map()
  let closed = false
  const installed = available()
  function scope(folder) {
    if (closed) throw new Error('Terminal service closed.')
    checkFolder(folder)
    if (!path.isAbsolute(folder) || /^[/\\]{2}/.test(folder) || /[\p{Cc}\p{Cf}]/u.test(folder))
      throw new Error('Choose a local project folder.')
    const target = fs.realpathSync.native(folder)
    const stat = fs.statSync(target, { bigint: true })
    if (path.relative(target, folder) !== '' || !stat.isDirectory())
      throw new Error('Project folder has changed.')
    return stat.dev + ':' + stat.ino
  }
  async function start(folder, p, identity) {
    const legacy = p.legacy
    if (legacy && [...sessions.values()].some((s) => s.folder === folder && s.pty))
      throw Error('A shell is already running here.')
    const shell = installed.find((s) => s.id === p.shell)
    if (!shell && !(spawn !== launch && ['cmd', 'powershell', 'pwsh', 'bash'].includes(p.shell)))
      throw Error('Choose a supported shell.')
    const size = dimensions(p)
    if (legacy && confirm && !(await confirm('Start a local shell?', folder, 'Start shell')))
      return null
    if (scope(folder) !== identity) throw Error('Project folder has changed.')
    if ([...sessions.values()].filter((s) => s.pty).length >= maxSessions)
      throw Error('End a running shell to start another. Four are allowed.')
    const pty = spawn(p.shell, folder, size)
    const session = {
      id: randomUUID(),
      identity,
      folder,
      title: shell?.label || p.shell,
      shell: p.shell,
      pty,
      start: 0,
      end: 0,
      blocks: [],
      exitCode: null
    }

    let paused = false,
      sent = 0,
      timer,
      tail = ''
    function send(data, meta = {}) {
      if (sessions.has(session.id)) push({ event: 'term', id: session.id, data, cursor: sent, ...meta })
    }
    function flush() {
      clearTimeout(timer)
      timer = null
      if (sent < session.end) {
        const { output } = snapshot(session, sent)
        sent = session.end
        send(output)
      }
      if (paused && session.pty) {
        paused = false
        pty.resume?.()
      }
    }
    session.cancel = () => clearTimeout(timer)
    pty.onData((text) => {
      if (!session.pty) return
      append(session, text)
      const chunk = tail + text
      for (const match of chunk.matchAll(/\x1b\](?:0|2);([^\x00-\x1f]{1,256})(?:\x07|\x1b\\)/g)) {
        session.title = match[1]
        send('', { title: session.title })
      }
      const index = chunk.lastIndexOf('\x1b]')
      tail =
        index >= 0 &&
        chunk.length - index < 270 &&
        !chunk.slice(index).includes('\x07') &&
        !chunk.slice(index).includes('\x1b\\')
          ? chunk.slice(index)
          : ''
      if (!timer) timer = setTimeout(flush, 12)
      if (!paused && session.end - sent >= 65536) {
        paused = true
        pty.pause?.()
      }
    })
    pty.onExit(({ exitCode }) => {
      pty._agent?._conoutSocketWorker?.dispose()
      pty._agent?.inSocket?.destroy()
      session.exitCode = exitCode
      session.pty = null
      flush()
      send('', { exited: true, exitCode })
    })
    pty.on?.('error', () => {
      session.exitCode = -1
      flush()
      send('', { exited: true, exitCode: -1 })
      try {
        terminate(session)
      } catch {}
    })
    if (legacy)
      for (const [key, value] of sessions)
        if (value.folder === folder && !value.pty) sessions.delete(key)
    if (sessions.size >= 8)
      for (const [key, value] of sessions) {
        if (!value.pty) {
          sessions.delete(key)
          break
        }
      }
    sessions.set(session.id, session)
    return legacy ? snapshot(session) : { id: session.id, shell: session.shell }
  }

  async function handle(action, p = {}) {
    if (closed) throw Error('Terminal service closed.')
    if (action === 'shells') return installed.map(({ id, label }) => ({ id, label }))
    const current = p.id
      ? sessions.get(p.id)
      : [...sessions.values()].find((s) => s.folder === p.folder)
    const folder = p.folder ?? current?.folder
    if (p.id && (!current || current.folder !== folder))
      throw Error('This terminal session is no longer available.')
    let identity
    try {
      identity = scope(folder)
      if ([...sessions.values()].some((s) => s.folder === folder && s.identity !== identity))
        throw new Error('Project folder has changed.')
    } catch (error) {
      for (const s of sessions.values())
        if (s.folder === folder) {
          sessions.delete(s.id)
          s.cancel()
          terminate(s)
        }
      throw error
    }
    if (action === 'list')
      return [...sessions.values()]
        .filter((s) => s.folder === folder)
        .map(({ id, shell, title, pty, exitCode }) => ({ id, shell, title, exited: !pty, exitCode }))
    if (action === 'open' || action === 'start')
      return start(
        folder,
        { ...p, shell: p.shell ?? installed[0]?.id, legacy: action === 'start' },
        identity
      )
    if (action === 'attach') return snapshot(current)

    if (!current || p.id !== current.id)
      throw new Error('This terminal session is no longer available.')
    if (action === 'poll') return snapshot(current, p.cursor)
    if (action === 'stop' || action === 'close') {
      current.cancel()
      terminate(current)
      sessions.delete(current.id)
      push({ event: 'term', id: current.id, closed: true })
      return true
    }
    if (!current.pty) throw new Error('The shell has exited.')
    if (action === 'input') {
      if (typeof p.text !== 'string' || p.text.length === 0 || p.text.length > 65536)
        throw new Error('Send up to 65,536 characters at once.')
      current.pty.write(p.text)
    } else if (action === 'resize') {
      const { cols, rows } = dimensions(p)
      current.pty.resize(cols, rows)
    } else if (action === 'interrupt') current.pty.write('\x03')
    else throw new Error('Unsupported terminal action.')
    return true
  }
  handle.close = () => {
    closed = true
    for (const session of sessions.values())
      try {
        session.cancel()
        terminate(session)
      } catch {}
    sessions.clear()
  }
  return handle
}
module.exports = { createTerminal }
