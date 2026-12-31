const { parentPort, workerData } = require('node:worker_threads')
const { createLink } = require('./link.cjs')
const { createScreen } = require('./screen.cjs')
const { serve } = require('./serve.cjs')

/** What IronErrorKind of the client means here. */
const kinds = {
  1: 'Remote Desktop sign-in refused.',
  2: 'Remote Desktop sign-in refused.',
  3: 'Remote Desktop access denied.',
  6: 'Remote Desktop encryption unavailable.'
}
/** The longest text that travels between the two clipboards. */
const longest = 1048576

/**
 * Runs IronRDP, which is made for a browser page, inside a worker of the runtime. The page would have to know
 * the password. Here only pictures leave. The client draws on a canvas and talks through a WebSocket, so it
 * gets stand-ins for both.
 */
async function start({ host, port, name, username, password, width, height, scale, layout }) {
  let problem = '',
    session,
    asking,
    release = () => {}
  const { screen, send, speaker } = serve(parentPort, createScreen, { input, resize, paste })

  globalThis.WebSocket = createLink({
    host,
    port,
    name,
    fail: (message) => (problem ||= message),
    ready: () => !!session,
    verify: (fingerprint, authorized) =>
      new Promise((resolve, reject) => {
        parentPort.postMessage({ certificate: { fingerprint, authorized } })
        parentPort.on('message', ({ trusted }) => {
          if (trusted === true) resolve()
          else if (trusted === false) reject(Error('Certificate rejected.'))
        })
      })
  })
  globalThis.CanvasRenderingContext2D = class {
    putImageData = ({ data, width, height }, x, y) => screen.draw(data, x, y, width, height)
  }
  globalThis.ImageData = class {
    constructor(data, width, height) {
      Object.assign(this, { data, width, height })
    }
  }
  const canvas = {
    getContext: () => new CanvasRenderingContext2D(),
    get width() {
      return screen.size.width
    },
    set width(value) {
      this.wide = value
    },
    get height() {
      return screen.size.height
    },
    // The client always sets both, the height last.
    set height(value) {
      screen.resize(this.wide, value)
    }
  }

  const iron = await import('@devolutions/iron-remote-desktop-rdp')
  await iron.init('ERROR')
  const { DesktopSize, SessionBuilder, InputTransaction, DeviceEvent, ClipboardData } = iron.Backend

  function input(events) {
    if (!session) return
    const batch = new InputTransaction()
    for (const [kind, a, b, c] of events)
      if (kind === 'key') batch.addEvent(b ? DeviceEvent.keyPressed(a) : DeviceEvent.keyReleased(a))
      else if (kind === 'char') {
        batch.addEvent(DeviceEvent.unicodePressed(a))
        batch.addEvent(DeviceEvent.unicodeReleased(a))
      } else if (kind === 'move') batch.addEvent(DeviceEvent.mouseMove(a, b))
      else if (kind === 'button')
        batch.addEvent(b ? DeviceEvent.mouseButtonPressed(a) : DeviceEvent.mouseButtonReleased(a))
      else if (kind === 'wheel') batch.addEvent(DeviceEvent.wheelRotations(a, b, c))
      else if (kind === 'locks') session.synchronizeLockKeys(!!(a & 1), !!(a & 2), !!(a & 4), !!(a & 8))
      else if (kind === 'release') session.releaseAllInputs()
    session.applyInputs(batch)
  }
  /**
   * The client drops a size it is given before the server has opened the channel for it, without a word. So it
   * is asked again a few times, unless the picture gets that size or another one is wanted.
   */
  function resize({ width, height, scale }, waits = [500, 1000, 2000]) {
    clearTimeout(asking)
    if (!session || (screen.size.width === width && screen.size.height === height)) return
    session.resize(width, height, scale)
    const [wait, ...rest] = waits
    if (wait) asking = setTimeout(resize, wait, { width, height, scale }, rest)
  }
  /** Resolves when the server has taken note of the text, so the keys that paste it can follow. */
  async function paste(text) {
    if (!session) return
    const data = new ClipboardData()
    // Windows ends its lines with both characters.
    data.addText('text/plain', text.slice(0, longest).replace(/\r?\n/g, '\r\n'))
    const noted = new Promise((resolve) => (release = resolve))
    await session.onClipboardPaste(data)
    await Promise.race([noted, new Promise((resolve) => setTimeout(resolve, 500))])
  }

  const Extension = iron.displayControl(true).constructor
  const [, domain, account] = /^([^\\]+)\\(.+)$/.exec(username) ?? [, undefined, username]
  let builder = new SessionBuilder()
    .proxyAddress('ws://localhost')
    .authToken('local')
    .destination(name + ':' + port)
    .desktopSize(new DesktopSize(width, height))
    .renderCanvas(canvas)
    .setCursorStyleCallbackContext(null)
    .setCursorStyleCallback((style, image, x, y) =>
      send({ cursor: style === 'url' ? { image, x: Math.round(x), y: Math.round(y) } : style })
    )
    .remoteClipboardChangedCallback((data) => {
      const item = data.items().find((entry) => entry.mimeType() === 'text/plain')
      const text = item?.value()
      if (typeof text === 'string' && text.length <= longest)
        send({ clipboard: text.replace(/\0+$/, '').replace(/\r\n/g, '\n') }, speaker())
    })
    .forceClipboardUpdateCallback(() => void session?.onClipboardPaste(new ClipboardData()))
  for (const extension of [
    iron.credentialsCallback(() => ({ username: account, password, domain })),
    iron.displayControl(true),
    iron.desktopScaleFactor(scale),
    iron.clientName('hwork'),
    iron.colorDepth(32),
    iron.keyboardLayout(layout),
    // The package has this one without a function of its own.
    new Extension('format_list_response_callback', () => release()),
    iron.audioPlayback(({ type, sampleRate, channels, data }) => {
      if (type !== 'wave' || speaker() === undefined) return
      // A sound is a byte 2, the number of channels, two zeros, the rate (uint32) and signed 16-bit samples.
      const bytes = Buffer.from(new ArrayBuffer(8 + data.length))
      bytes[0] = 2
      bytes[1] = channels
      bytes.writeUInt32LE(sampleRate, 4)
      bytes.set(data, 8)
      send(bytes, speaker())
    })
  ])
    builder = builder.extension(extension)
  try {
    session = await builder.connect()
  } catch (error) {
    const kind = typeof error?.kind === 'function' ? error.kind() : 0
    return parentPort.postMessage({ failed: problem || kinds[kind] || 'Remote Desktop failed.' })
  }
  parentPort.on('message', ({ stop }) => stop && session.shutdown())
  parentPort.postMessage({ ready: true })
  try {
    const end = await session.run()
    parentPort.postMessage({ ended: String(end.reason()).slice(0, 300) })
  } catch {
    parentPort.postMessage({ ended: problem || 'Remote Desktop connection lost.' })
  }
}
start(workerData).catch(() => parentPort.postMessage({ failed: 'Remote Desktop failed.' }))
