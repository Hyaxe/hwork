const { randomUUID } = require('node:crypto')
const { request } = require('./network.cjs')
/**
 * sshd prints the login text (message of the day, last login) once per connection, in its first shell.
 * Later shells on the same connection start with the part they did not print themselves.
 */
function greet(session, first) {
  const line = first
    .split(/\r?\n/)
    .map((text) => text.trim())
    .find(Boolean)
  const at = line ? session.greeting.indexOf(line) : -1
  return at < 0 ? session.greeting : session.greeting.slice(0, at)
}
/** `chat` is the thread that controls it. `filter` splits what arrives into text and marks. */
async function terminal(session, push, { chat = null, filter = (data) => [{ text: data }] } = {}) {
  const stream = await request((done) =>
    session.client.shell({ term: 'xterm-256color', cols: 90, rows: 28 }, done)
  )
  if (session.closed) {
    stream.destroy()
    throw Error('Disconnected.')
  }
  const id = randomUUID()
  const opening = session.greeting === undefined
  if (opening) session.greeting = ''
  const term = {
    id,
    stream,
    output: opening ? (session.banner ?? '') : '',
    opening,
    fresh: !opening,
    chat,
    watchers: new Set(),
    rows: 28,
    cols: 90
  }
  /** Keeps what the screen shows and sends it on. Marks say whether a command is running. */
  term.receive = (parts) => {
    let text = ''
    for (const part of parts) {
      if (part.mark !== undefined) {
        term.busy = part.mark === 'start'
        if (!term.busy) term.line = 0
      } else {
        text += part.text
        term.output = (term.output + part.text).slice(-256 * 1024)
      }
      for (const watch of term.watchers) watch(part)
    }
    return Promise.resolve(text && push({ event: 'term', id, data: text }))
  }
  session.terms.set(id, term)
  stream.setEncoding('utf8')
  stream.on('data', (data) => {
    if (term.fresh) {
      term.fresh = false
      data = greet(session, data) + data
    }
    const sent = term.receive(filter(data))
    // Whatever arrives before the first key press, without the prompt on the last line.
    if (term.opening) {
      const text = term.output.slice(0, 32 * 1024)
      session.greeting = text.slice(0, text.lastIndexOf('\n') + 1)
    }
    stream.pause()
    sent.then(
      () => setImmediate(() => stream.resume()),
      () => stream.destroy()
    )
  })
  stream.on('error', () => stream.destroy())
  stream.on('close', () => {
    session.terms.delete(id)
    for (const watch of term.watchers) watch(null)
    push({ event: 'servers' })
  })
  push({ event: 'servers' })
  return { id }
}
function exec(session, data, signal) {
  if (typeof data.command !== 'string' || !data.command.trim() || data.command.length > 16384)
    throw Error('Invalid command.')
  return new Promise((resolve, reject) => {
    let channel,
      finished = false,
      output = '',
      exitCode = null
    const timeout = setTimeout(
      () => finish('Command timed out.'),
      Math.min(60000, Math.max(100, Number(data.timeout) || 15000))
    )
    const cancel = () => finish('Command cancelled.')
    function finish(error, truncated = false) {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      if (error || truncated) channel?.close()
      if (error) reject(Error(error))
      else resolve({ output, exitCode, truncated })
    }
    signal.addEventListener('abort', cancel, { once: true })
    session.client.exec(data.command, (err, stream) => {
      if (err) return finish('SSH command failed.')
      if (finished) return stream.close()
      channel = stream
      stream.on('exit', (code) => {
        exitCode = code
      })
      stream.on('error', () => finish('SSH command failed.'))
      stream.on('close', () => finish())
      for (const source of [stream, stream.stderr]) {
        source.setEncoding('utf8')
        source.on('data', (chunk) => {
          if (finished) return
          output += chunk
          if (output.length > 65536) {
            output = output.slice(0, 65536)
            finish(null, true)
          }
        })
      }
    })
  })
}
module.exports = { terminal, exec }
