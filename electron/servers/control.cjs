const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const { terminal } = require('./channels.cjs')

/** An error the agent may read. Its text never carries output, addresses or secrets. */
class ControlError extends Error {}

const keys = {
  enter: '\r',
  tab: '\t',
  escape: '\x1b',
  backspace: '\x7f',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  page_up: '\x1b[5~',
  page_down: '\x1b[6~',
  ctrl_c: '\x03',
  ctrl_d: '\x04',
  ctrl_z: '\x1a'
}
const names = ['terminal_run', 'terminal_read', 'terminal_input']
/** A longer wait would outlive a one-time approval and the patience of some CLIs. */
const longest = 45
const hidden = /[^\P{Cc}\n\t]/u
const prompt = /[$#%>❯»›λ]\s*$/u
const asking = /[$#%>❯»›λ?:\]]\s*$/u
const secret = /\b(?:password|passphrase|passcode|verification code|one-time|otp|pin)\b[^\n]*[:?]\s*$/i

/** Refuses what cannot run before anyone is asked to approve it. */
function check(name, args) {
  if (name === 'terminal_run') {
    if (!args.command.trim() || args.command.length > 16384) throw new ControlError('Invalid command.')
    if (hidden.test(args.command))
      throw new ControlError(
        'A command cannot contain control characters. Press keys with terminal_input.'
      )
  }
  if (name === 'terminal_input') {
    if (!args.text && !args.key) throw new ControlError('Specify text, a key or both.')
    if (args.key && !Object.hasOwn(keys, args.key))
      throw new ControlError('Unknown key. Use one of ' + Object.keys(keys).join(', ') + '.')
    if (args.text && (args.text.length > 16384 || /\p{Cc}/u.test(args.text)))
      throw new ControlError('Text is one line without control characters. Use key for the rest.')
  }
}

/** What a person would read on the screen after `raw`, without colours or cursor movements. */
function plain(raw, height = 28, width = 1000) {
  const lines = ['']
  /** Rows that continue the one above because it was too long for the screen. */
  const wrapped = new Set()
  let row = 0,
    col = 0
  const go = (next) => {
    row = Math.max(0, next)
    while (lines.length <= row) lines.push('')
  }
  const token =
    /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\|$)|\x1b[ -/]*[^\x1b]?|[^\P{Cc}\x1b]|[^\p{Cc}]+/gu
  for (const [text, params, final] of raw.matchAll(token)) {
    if (final) {
      const [a, b] = params.split(';').map((n) => parseInt(n) || 0)
      const by = Math.min(a || 1, 1000)
      const top = Math.max(0, lines.length - height)
      if (final === 'A') go(row - by)
      else if (final === 'B') go(row + by)
      else if (final === 'C') col += by
      else if (final === 'D') col = Math.max(0, col - by)
      else if (final === 'G') col = by - 1
      else if (final === 'H' || final === 'f') {
        go(top + by - 1)
        col = Math.min(b || 1, 1000) - 1
      } else if (final === 'K')
        lines[row] =
          a === 2 ? '' : a === 1 ? ' '.repeat(col) + lines[row].slice(col) : lines[row].slice(0, col)
      else if (final === 'J') {
        if (a) lines.fill('', top)
        else {
          lines[row] = lines[row].slice(0, col)
          lines.fill('', row + 1)
        }
      }
    } else if (text === '\n') {
      go(row + 1)
      wrapped.delete(row)
      col = 0
    } else if (text === '\r') col = 0
    else if (text === '\b') col = Math.max(0, col - 1)
    else if (text === '\t') col += 8 - (col % 8)
    else if (!/^\p{Cc}/u.test(text)) {
      for (let at = 0; at < text.length;) {
        if (col >= width) {
          go(row + 1)
          wrapped.add(row)
          col = 0
        }
        const part = text.slice(at, at + width - col)
        lines[row] = lines[row].slice(0, col).padEnd(col) + part + lines[row].slice(col + part.length)
        col += part.length
        at += part.length
      }
    }
  }
  return lines
    .map((line, i) => (i && !wrapped.has(i) ? '\n' : '') + (wrapped.has(i + 1) ? line : line.trimEnd()))
    .join('')
}
const screen = (term, raw) => plain(raw, term.rows, term.cols)
const lastLine = (raw) => plain(raw.slice(-4096)).trimEnd().split('\n').at(-1)
/** Which of two modes a program set last. */
const mode = (raw, code) =>
  raw.lastIndexOf('\x1b[?' + code + 'h') > raw.lastIndexOf('\x1b[?' + code + 'l')

function clip(text) {
  text = text.replace(/^\n+|\s+$/g, '')
  if (text.length <= 24000) return text
  return (
    text.slice(0, 4000) + '\n[' + (text.length - 24000) + ' characters left out]\n' + text.slice(-20000)
  )
}

/**
 * Makes the shell report when a command starts and how it ended, in escape codes that the runtime
 * takes out of the stream. It defines a function in this shell only and writes nothing to disk.
 */
const setup = (token) => {
  const mark = '\\033]7733;' + token + ';'
  return (
    ` __hwork() { __hw=$?; printf '${mark}%s\\007' "$__hw"; return $__hw; };` +
    ` if [ -n "$ZSH_VERSION" ]; then eval '__hwork_start() { printf "${mark}start\\007"; }; precmd_functions=(__hwork $precmd_functions); preexec_functions=($preexec_functions __hwork_start)';` +
    ` elif [ -n "$BASH_VERSION" ]; then PROMPT_COMMAND="__hwork\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"; PS0='${mark}start\\007'"$PS0";` +
    ` else PS1='$(__hwork)'"$PS1"; fi\r`
  )
}

/** Splits a stream into text and marks. A mark can arrive in pieces. */
function reader(token) {
  const head = '\x1b]7733;' + token + ';'
  let held = ''
  return (data) => {
    const parts = []
    data = held + data
    held = ''
    for (;;) {
      const at = data.indexOf(head)
      const end = at < 0 ? -1 : data.indexOf('\x07', at)
      if (end >= 0) {
        parts.push({ text: data.slice(0, at) }, { mark: data.slice(at + head.length, end) })
        data = data.slice(end + 1)
        continue
      }
      let cut = at
      if (cut < 0) {
        const escape = data.lastIndexOf('\x1b')
        if (escape >= 0 && head.startsWith(data.slice(escape))) cut = escape
      }
      if (cut >= 0 && data.length - cut < head.length + 16) {
        held = data.slice(cut)
        data = data.slice(0, cut)
      }
      parts.push({ text: data })
      return parts
    }
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Opens a terminal for a chat. Until the shell answers, only its login text reaches the screen. */
async function open(session, push, thread) {
  const token = randomBytes(12).toString('hex')
  let term,
    seen = '',
    shown = null,
    ready
  const answered = new Promise((resolve) => (ready = resolve))
  const read = reader(token)
  const { id } = await terminal(session, push, {
    chat: thread,
    filter(data) {
      const parts = read(data)
      if (shown === null) {
        const first = parts.findIndex((part) => part.mark !== undefined)
        if (first < 0) {
          seen += data
          return []
        }
        const greeting = seen.slice(0, term?.typedAt ?? seen.length)
        shown = true
        term.hooked = true
        ready()
        return [{ text: greeting.slice(0, greeting.lastIndexOf('\n') + 1) }, ...parts.slice(first + 1)]
      }
      return parts
    }
  })
  term = session.terms.get(id)
  if (!term) throw new ControlError('The terminal closed.')
  const { stream } = term
  // The first prompt ends the login text.
  for (let quiet = 0, size = -1, tries = 0; quiet < 3 && tries < 50; tries++) {
    await sleep(100)
    quiet = seen.length && seen.length === size ? quiet + 1 : 0
    size = seen.length
  }
  term.typedAt = seen.length
  if (!stream.writable) throw new ControlError('The terminal closed.')
  stream.write(setup(token))
  await Promise.race([answered, sleep(5000), once(stream, 'close').catch(() => {})])
  if (!session.terms.has(id)) throw new ControlError('The terminal closed.')
  if (shown === null) {
    // Not a shell this understands. It still works by watching for its prompt.
    shown = true
    term.receive([{ text: seen }])
  }
  return term
}

/**
 * Counts what the person has on the command line, so a command never lands behind half a line of
 * theirs. Only the length is kept: it may be a password.
 */
function typed(term, text) {
  if (mode(term.output, 1049)) return void (term.line = 0)
  text = text.replace(/\x1b\[20[01]~/g, '')
  // Up, Ctrl+P and Ctrl+R bring back an earlier command.
  if (/^\x1b[[O]A$|^[\x10\x12]$/.test(text)) term.line = term.line || 1
  if (text.startsWith('\x1b')) return
  for (const char of text) {
    if (/[\r\n\x03\x04\x15]/.test(char)) term.line = 0
    else if (char === '\x7f' || char === '\b') term.line = Math.max(0, (term.line || 0) - 1)
    else if (!/\p{Cc}/u.test(char)) term.line = (term.line || 0) + 1
  }
}

/** Collects output until the command ends, something waits for an answer or time runs out. */
function follow(term, { before, ends, idle, seconds, signal, write, skip = 0 }) {
  return new Promise((resolve, reject) => {
    let output = '',
      finished = false,
      quiet
    const deadline = setTimeout(() => finish('running'), seconds * 1000)
    function stop() {
      finished = true
      clearTimeout(deadline)
      clearTimeout(quiet)
      term.watchers.delete(watch)
      signal?.removeEventListener('abort', abort)
    }
    function finish(state, exitCode = null) {
      if (finished) return
      stop()
      if (state === 'done' && !term.hooked) output = output.slice(0, output.lastIndexOf('\n') + 1)
      const lines = output.split('\n')
      resolve({
        output: clip(screen(term, skip && lines.length > skip ? lines.slice(skip).join('\n') : output)),
        state,
        exitCode,
        password: state === 'waiting' && secret.test(lastLine(output))
      })
    }
    function abort() {
      if (finished) return
      stop()
      if (write && term.stream.writable) {
        term.stream.write('\x03')
        term.interrupted = Date.now()
      }
      reject(new ControlError('Cancelled.'))
    }
    function watch(part) {
      if (part === null) {
        stop()
        return reject(new ControlError('The terminal closed.'))
      }
      if (part.mark === 'start') {
        output = ''
        skip = 0
      } else if (part.mark !== undefined) {
        if (ends) finish('done', /^\d{1,3}$/.test(part.mark) ? +part.mark : null)
      } else {
        output = (output + part.text).slice(-400000)
        listen()
      }
    }
    function listen() {
      clearTimeout(quiet)
      quiet = setTimeout(
        () => {
          const line = lastLine(output)
          const full = mode(term.output, 1049)
          if (!term.hooked && !full && (prompt.test(line) || (before && line === before)))
            return finish('done')
          if (term.hooked && !term.busy) return finish('done')
          if (!full && line && asking.test(line)) return finish('waiting')
          if (idle) finish('running')
        },
        term.hooked ? 1200 : 500
      )
    }
    if (signal?.aborted) return reject(new ControlError('Cancelled.'))
    signal?.addEventListener('abort', abort, { once: true })
    term.watchers.add(watch)
    listen()
    if (write) term.stream.write(write)
  })
}

const seconds = (value, fallback) => Math.min(longest, Math.max(1, Number(value) || fallback))

function report({ output, state, exitCode, password }) {
  const end = {
    done: exitCode === null ? '[finished]' : '[finished, exit code ' + exitCode + ']',
    waiting: password
      ? '[it asks for a password: tell the user to type it in the terminal, never in the chat]'
      : '[waiting for input: answer with terminal_input]',
    running: '[still running: look again with terminal_read, or press ctrl_c with terminal_input]'
  }[state]
  return (output ? output + '\n' : '') + end
}

/** The terminal tools of a chat. Permission was checked by the caller. */
async function control(session, push, thread, name, args, signal) {
  check(name, args)
  let term = [...session.terms.values()].find((item) => item.chat === thread)
  if (!term) {
    if (name !== 'terminal_run')
      throw new ControlError('This chat has no terminal yet. terminal_run opens one.')
    session.opening ??= new Map()
    if (!session.opening.has(thread))
      session.opening.set(
        thread,
        open(session, push, thread).finally(() => session.opening.delete(thread))
      )
    term = await session.opening.get(thread)
  } else if (session.opening?.has(thread)) term = await session.opening.get(thread)
  if (signal?.aborted) throw new ControlError('Cancelled.')
  if (term.controlled) throw new ControlError('Another call is using this terminal. Wait for it.')
  term.controlled = true
  try {
    if (name === 'terminal_read') {
      let state = term.hooked ? (term.busy ? 'running' : 'done') : null
      if (args.wait && state !== 'done')
        state = (await follow(term, { ends: true, seconds: seconds(args.wait, 5), signal })).state
      const shown = screen(term, term.output.slice(-65536)).trimEnd().split('\n').slice(-200)
      return (
        clip(shown.join('\n')) +
        (state ? '\n[' + (state === 'done' ? 'at the prompt' : state) + ']' : '')
      )
    }
    // The Ctrl+C of a cancelled command may still be on its way.
    while (term.hooked && term.busy && Date.now() - term.interrupted < 1500) await sleep(40)
    const before = lastLine(term.output)
    if (name === 'terminal_input') {
      if (args.text && secret.test(before))
        throw new ControlError('The terminal asks for a password. Tell the user to type it there.')
      return report(
        await follow(term, {
          before,
          ends: true,
          idle: true,
          seconds: seconds(args.wait, 10),
          signal,
          write: (args.text || '') + (args.key ? keys[args.key] : '')
        })
      )
    }
    if (term.line)
      throw new ControlError(
        'The user has unfinished text on the command line. Ask them to run or clear it first.'
      )
    if (term.hooked ? term.busy : mode(term.output, 1049) || !prompt.test(before))
      throw new ControlError(
        'A program is running in the terminal. See it with terminal_read, and answer or stop it with terminal_input.'
      )
    const command = args.command.replace(/\s+$/, '')
    const many = command.includes('\n')
    if (many && !mode(term.output, 2004))
      throw new ControlError('This shell takes one line at a time. Join the lines with && or ;')
    term.busy = true
    return report(
      await follow(term, {
        before,
        ends: true,
        seconds: seconds(args.wait, 20),
        signal,
        // Without a start mark, the output begins after the echo of what was typed.
        skip: command.split('\n').length,
        write: many ? '\x1b[200~' + command + '\x1b[201~\r' : command + '\r'
      })
    )
  } finally {
    term.controlled = false
  }
}

/** Points a chat at a terminal the person chose, or back at one of its own. */
function bind(session, thread, terminalId) {
  if (typeof thread !== 'string' || !thread || thread.length > 128) throw Error('Specify a thread.')
  const next = terminalId ? session.terms.get(terminalId) : null
  if (terminalId && !next) throw Error('Terminal not found.')
  const old = [...session.terms.values()].filter((term) => term.chat === thread)
  if (session.opening?.has(thread) || next?.controlled || old.some((term) => term.controlled))
    throw Error('A command is running for this chat. Wait for it to end.')
  for (const term of old) term.chat = null
  if (next) next.chat = thread
  return true
}

module.exports = { ControlError, names, keys, check, control, bind, typed, plain, reader, setup }
