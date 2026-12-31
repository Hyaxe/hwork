const whole = (value, least, limit) => Number.isInteger(value) && value >= least && value <= limit
const valid = {
  key: ([, code, down]) => whole(code, 1, 0xffff) && typeof down === 'boolean',
  move: ([, x, y]) => whole(x, 0, 0xffff) && whole(y, 0, 0xffff),
  button: ([, button, down]) => whole(button, 0, 4) && typeof down === 'boolean',
  wheel: ([, vertical, amount, unit]) =>
    typeof vertical === 'boolean' &&
    Number.isFinite(amount) &&
    Math.abs(amount) <= 32767 &&
    whole(unit, 0, 2),
  locks: ([, bits]) => whole(bits, 0, 15),
  release: () => true
}
/** Whether an event shows that a person wants the desktop. Moving over it does not. */
const takes = ([kind, , down]) => kind === 'wheel' || ((kind === 'key' || kind === 'button') && down)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Picture sizes that Remote Desktop takes: 200 to 8192, with an even width. */
function shape({ width, height, scale } = {}) {
  const fit = (value, usual) =>
    Number.isFinite(value) ? Math.min(8192, Math.max(200, Math.round(value))) : usual
  return {
    width: fit(width, 1280) & ~1,
    height: fit(height, 800),
    scale: Number.isFinite(scale) ? Math.min(500, Math.max(100, Math.round(scale))) : 100
  }
}

/** Joins the windows that show a desktop with the worker that runs it. */
function serve(port, createScreen, { input, resize, paste }) {
  const viewers = new Set()
  /** The action of a chat that waits or runs. */
  let job = null,
    told = 0
  let cursor = 'default',
    active,
    queue = Promise.resolve()
  function post(to, data) {
    if (Buffer.isBuffer(data)) port.postMessage({ to, bytes: data }, [data.buffer])
    else port.postMessage({ to, data })
  }
  const screen = createScreen(post)
  function send(data, to) {
    if (data.cursor) cursor = data.cursor
    for (const id of to === undefined ? viewers : [to]) if (viewers.has(id)) post(id, data)
  }
  function take(id, message) {
    if (message.next) return screen.next(id)
    if (message.size) return resize(shape(message.size))
    if (Array.isArray(message.input)) {
      active = id
      let events = message.input
        .slice(0, 256)
        .filter(
          (event) => Array.isArray(event) && Object.hasOwn(valid, event[0]) && valid[event[0]](event)
        )
      if (events.some(takes)) touched()
      // A pointer that only passes by would pull along what a chat is dragging.
      else if (job) events = events.filter(([kind]) => kind !== 'move')
      queue = queue.then(() => input(events)).catch(() => {})
    } else if (typeof message.paste === 'string')
      queue = queue.then(() => paste(message.paste)).catch(() => {})
  }
  /** The person has the last word, so what a chat does stops at once. */
  function touched() {
    if (job) job.halted = true
    if (Date.now() - told < 250) return
    told = Date.now()
    port.postMessage({ touched: true })
  }
  async function act(mine, { ask, steps, size }) {
    try {
      const { width, height } = screen.size
      if (size && (size.width !== width || size.height !== height))
        return port.postMessage({ answer: ask, moved: true })
      await input([['release']])
      for (const step of steps) {
        if (mine.halted) break
        if (typeof step === 'number') await sleep(step)
        else await input(step)
      }
      if (mine.halted) await input([['release']])
      port.postMessage({ answer: ask, done: !mine.halted })
    } catch {
      port.postMessage({ answer: ask, failed: true })
    } finally {
      if (job === mine) job = null
    }
  }
  /** Copies the picture, after a pause or once it stays the same for a moment. */
  async function shoot({ ask, shot }) {
    if (shot.wait) await sleep(shot.wait * 1000)
    if (shot.settle) {
      const start = Date.now()
      await sleep(300)
      while (Date.now() - screen.drawn < 400 && Date.now() - start < 3000) await sleep(50)
    }
    const pixels = screen.copy()
    port.postMessage({ answer: ask, pixels, ...screen.size }, [pixels.buffer])
  }
  port.on('message', (data) => {
    const { join, leave, from, message } = data
    if (data.shot) void shoot(data)
    else if (data.steps) {
      const mine = (job = { halted: false })
      queue = queue.then(() => act(mine, data))
    } else if (data.halt) {
      if (job) job.halted = true
    } else if (join !== undefined) {
      viewers.add(join)
      active ??= join
      screen.add(join)
      post(join, { cursor })
    } else if (leave !== undefined) {
      viewers.delete(leave)
      screen.remove(leave)
      if (active === leave) {
        active = viewers.values().next().value
        // Keys held in a window that closed would stay down on the server.
        queue = queue.then(() => input([['release']])).catch(() => {})
      }
    } else if (from !== undefined && viewers.has(from)) take(from, message)
  })
  return { screen, send, speaker: () => active }
}
module.exports = { serve, shape }
