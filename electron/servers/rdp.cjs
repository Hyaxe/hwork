const crypto = require('node:crypto')
const net = require('node:net')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { Worker } = require('node:worker_threads')
const { openTunnel } = require('./network.cjs')
const { ControlError } = require('./control.cjs')
const { shape } = require('./desktop/serve.cjs')

/** Asks for the RDP handshake and leaves. No name or password is sent. */
function probe(host, port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port })
    let answer = Buffer.alloc(0)
    const fail = (text) => {
      socket.destroy()
      reject(Error(text))
    }
    socket.setTimeout(15000, () => fail('Remote Desktop unreachable.'))
    socket.on('error', () => fail('Remote Desktop unreachable.'))
    socket.on('close', () => fail('Remote Desktop did not answer.'))
    socket.on('connect', () =>
      // TPKT, an X.224 connection request, and the offer of TLS or network level authentication.
      socket.write(Buffer.from('030000130ee000000000000100080003000000', 'hex'))
    )
    socket.on('data', (chunk) => {
      answer = Buffer.concat([answer, chunk])
      if (answer.length < 6) return
      if (answer[0] !== 3 || answer[5] !== 0xd0) return fail('Remote Desktop did not answer.')
      resolve()
      socket.destroy()
    })
  })
}

const usLayout = 0x409
let layout
/** The keyboard of this Windows user. Keys travel by position, so the server has to use the same one. */
function keyboard() {
  const read = (key, name) =>
    new Promise((resolve) =>
      execFile(
        path.join(process.env.SystemRoot, 'System32', 'reg.exe'),
        ['query', 'HKCU\\Keyboard Layout\\' + key, '/v', name],
        { windowsHide: true, timeout: 5000 },
        (error, text) => resolve(/REG_SZ\s+([0-9a-f]{8})\s*$/im.exec(text ?? '')?.[1])
      )
    )
  return (layout ??=
    process.platform === 'win32'
      ? read('Preload', '1').then(async (id) =>
          id ? parseInt((await read('Substitutes', id)) ?? id, 16) : usLayout
        )
      : Promise.resolve(usLayout))
}

function rdpConnection(row, options) {
  const { ui, vault, pin, mismatch, closed, active, visible, size } = options
  const { engine = path.join(__dirname, 'desktop', 'worker.cjs') } = options
  const viewers = new Map(),
    questions = new Map()
  let worker,
    next = 0,
    ending = ''

  async function verify({ fingerprint, authorized }) {
    if (authorized || fingerprint === row.fingerprint) return true
    if (row.fingerprint) {
      if (!session.closed) mismatch(fingerprint)
      throw Error('Remote Desktop certificate changed. Connection refused.')
    }
    const ok = await ui.confirm({
      title: 'Verify the certificate of this desktop',
      detail:
        row.host +
        ':' +
        row.port +
        '\n\n' +
        fingerprint +
        '\n\nComputers usually make this certificate themselves, so no known authority vouches for it. Compare its fingerprint with the administrator.',
      tone: 'danger',
      confirm: 'Trust and connect'
    })
    if (session.closed) throw Error('Disconnected.')
    if (!ok) throw Error('Certificate rejected.')
    pin(row, fingerprint)
    return true
  }
  function run(data) {
    return new Promise((resolve, reject) => {
      const thread = (worker = new Worker(engine, { workerData: data, stdout: true, stderr: true }))
      // The client may print addresses or names, which have no place in the output of hwork.
      thread.stdout.resume()
      thread.stderr.resume()
      thread.on('message', (message) => {
        if (message.to !== undefined) viewers.get(message.to)?.(message.bytes ?? message.data)
        else if (message.answer !== undefined) questions.get(message.answer)?.(message)
        else if (message.touched) {
          session.touched = Date.now()
          options.touched?.(session)
        } else if (message.certificate)
          verify(message.certificate).then(
            () => thread.postMessage({ trusted: true }),
            (error) => {
              reject(error)
              thread.postMessage({ trusted: false })
            }
          )
        else if (message.ready) resolve()
        else if (message.failed) reject(Error(message.failed))
        else if (message.ended !== undefined) {
          ending = message.ended
          session.stop()
        }
      })
      const gone = () => {
        reject(Error('Remote Desktop failed.'))
        session.stop()
      }
      thread.once('error', gone).once('exit', gone)
    })
  }
  const session = {
    sessionId: crypto.randomUUID(),
    ready: false,
    closed: false,
    tunnels: new Map(),
    terms: new Map(),
    async start() {
      let { host, port } = row
      if (session.jump) {
        const tunnel = await openTunnel(session.jump, { target: host, remotePort: port, localPort: 0 })
        host = '127.0.0.1'
        port = tunnel.localPort
      }
      await probe(host, port)
      if (session.closed) throw Error('Disconnected.')
      if (!visible) return
      const password = await vault.get(
        row.id,
        'Remote Desktop password for ' + row.username + ' @ ' + row.host + ':' + row.port
      )
      const layout = (session.layout = await keyboard())
      if (session.closed) throw Error('Disconnected.')
      await run({
        host,
        port,
        name: row.host,
        username: row.username,
        password,
        layout,
        ...shape(size)
      }).catch((error) => {
        throw session.closed && !ending ? Error('Disconnected.') : error
      })
      if (session.closed) throw Error('Disconnected.')
      session.ready = true
    },
    /** Asks the worker for a picture or an action, for a chat. */
    ask(message, signal) {
      return new Promise((resolve, reject) => {
        const id = ++next
        const end = (answer, problem) => {
          clearTimeout(timer)
          questions.delete(id)
          signal?.removeEventListener('abort', abort)
          if (problem || answer.failed)
            reject(new ControlError(problem ?? 'The desktop did not take that.'))
          else resolve(answer)
        }
        const abort = () => {
          if (message.steps) session.halt()
          end(null, 'Cancelled.')
        }
        const timer = setTimeout(() => {
          session.halt()
          end(null, 'The desktop does not answer.')
        }, 40000)
        if (session.closed) return end(null, 'The desktop disconnected.')
        if (signal?.aborted) return end(null, 'Cancelled.')
        signal?.addEventListener('abort', abort, { once: true })
        questions.set(id, end)
        worker.postMessage({ ask: id, ...message })
      })
    },
    /** Ends the action of a chat and lets go of what it held. */
    halt() {
      if (!session.closed) worker.postMessage({ halt: true })
    },
    /** Shows the desktop in one more window. `send` gets pictures and sounds as bytes and the rest as objects. */
    view(send) {
      const id = ++next
      viewers.set(id, send)
      worker.postMessage({ join: id })
      return {
        take: (message) => worker.postMessage({ from: id, message }),
        close() {
          if (viewers.delete(id) && !session.closed) worker.postMessage({ leave: id })
        }
      }
    },
    stop() {
      if (session.closed) return
      session.closed = true
      for (const send of viewers.values()) send({ ended: ending })
      viewers.clear()
      for (const end of [...questions.values()]) end(null, 'The desktop disconnected.')
      if (worker) {
        const thread = worker
        // Signs off when it can. The session stays open on the server.
        thread.postMessage({ stop: true })
        setTimeout(() => void thread.terminate(), 500).unref()
      }
      session.jump?.stop()
      active.delete(session)
      closed(session)
    }
  }
  active.set(session, row.id)
  return session
}
module.exports = { rdpConnection, probe }
