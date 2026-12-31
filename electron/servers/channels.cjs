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
async function terminal(session, push) {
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
  const term = { id, stream, output: opening ? (session.banner ?? '') : '', opening, fresh: !opening }
  session.terms.set(id, term)
  stream.setEncoding('utf8')
  stream.on('data', (data) => {
    if (term.fresh) {
      term.fresh = false
      data = greet(session, data) + data
    }
    term.output = (term.output + data).slice(-256 * 1024)
    // Whatever arrives before the first key press, without the prompt on the last line.
    if (term.opening) {
      const text = term.output.slice(0, 32 * 1024)
      session.greeting = text.slice(0, text.lastIndexOf('\n') + 1)
    }
    stream.pause()
    Promise.resolve(push({ event: 'term', id, data })).then(
      () => setImmediate(() => stream.resume()),
      () => stream.destroy()
    )
  })
  stream.on('error', () => stream.destroy())
  stream.on('close', () => {
    session.terms.delete(id)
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
