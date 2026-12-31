const { verifySession, validId } = require('../sessions.cjs')

const { randomUUID } = require('node:crypto')
const { definitions, names } = require('./registry.cjs')
const { createMeter } = require('../analytics.cjs')
const { redactor } = require('./redact.cjs')
const { ProviderError } = require('./errors.cjs')
/** `gate` returns a promise while the CLI of a provider is being replaced. */
function pool(host, gate) {
  const idle = new Map()
  function drop(thread) {
    const entry = idle.get(thread)
    if (!entry) return
    clearTimeout(entry.timer)
    idle.delete(thread)
    entry.driver?.close()
    entry.relay?.close()
  }
  function release(index) {
    for (const [id, entry] of idle) if (entry.index === index) drop(id)
  }
  function run(o, emit) {
    const { session, thread, index, turn } = o
    const claim = session && verifySession(session, o)
    const meter = createMeter(index, o.model)
    const images = o.images || []
    const content = images.length
      ? [
          { type: 'text', text: o.prompt },
          ...images.map(({ url }) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: url.slice(5, url.indexOf(';')),
              data: url.split(',')[1]
            }
          }))
        ]
      : null
    // An examiner only reads the project, so it gets no servers, databases or other chats.
    const endpoint =
      o.helper === 'examiner'
        ? undefined
        : host.agentEndpoint?.(thread, turn, {
            instructions: definitions[index].tells === 'tools' ? o.instructions : '',
            access: o.access
          })
    const proxy = !!(endpoint?.path && host.agent?.handle && !host.test)
    const key = JSON.stringify([
      session?.scope,
      o.model,
      o.effort,
      o.access,
      o.captures,
      proxy ? 'relay' : endpoint?.url,
      proxy ? null : endpoint?.headers
    ])
    let entry = session && idle.get(thread)
    if (
      entry &&
      (!session.resume || entry.id !== session.resume || entry.key !== key || entry.driver.closed)
    ) {
      drop(thread)
      entry = null
    }
    if (!entry)
      entry = { key, index, relay: proxy ? require('./relay.cjs').relay(host.agent, o.access) : null }
    entry.relay?.set(endpoint)
    clearTimeout(entry.timer)
    if (session) idle.delete(thread)
    let driver = entry.driver
    let id,
      done = false
    let resolve
    const finished = new Promise((r) => (resolve = r))
    function finish(step, error = '', lost = false) {
      if (done) return
      done = true
      entry.emit = null
      entry.relay?.set(null)
      endpoint?.close?.()
      if (session && id && step === 'Done' && !driver.closed) {
        idle.set(thread, entry)
        entry.timer = setTimeout(() => drop(thread), 300000)
        entry.timer.unref()
      } else {
        driver?.close()
        entry.relay?.close()
      }
      resolve({ step, error, lost, sessionId: id, tokens: meter.total() })
    }
    entry.emit = (e) => {
      if (done) return
      if (e.event === 'session') {
        if (!session) return
        if (id === e.id) return
        try {
          if (
            id ||
            !validId(index, e.id) ||
            (session.resume && session.resume !== e.id) ||
            !claim(e.id)
          )
            throw Error()
          entry.id = id = e.id
        } catch {
          finish('Failed', 'Provider session mismatch. Start a fresh session.')
        }
      } else if (e.event === 'usage' || e.event === 'limits') {
        meter.observe(e.raw || {}, e.usage)
        emit({ ...e, metrics: meter.snapshot(), tokens: meter.total() })
      } else if (e.event === 'complete') finish(e.step || 'Done', e.error, e.lost)
      else if (!session || id) emit(e)
    }
    if (entry.id) entry.emit({ event: 'session', id: entry.id })
    async function dispatch() {
      if (!driver) {
        const updating = gate?.(index)
        if (updating) {
          emit({
            event: 'item',
            item: {
              id: randomUUID(),
              kind: 'notice',
              level: 'info',
              text: 'Waiting for the update of ' + names[index] + ' to finish.',
              status: 'done'
            }
          })
          await updating
          if (done) return
        }
        const connection = entry.relay
          ? await entry.relay.ready
          : endpoint && { url: endpoint.url, headers: endpoint.headers }
        if (done) return
        const secrets = Object.values(connection?.headers || {})
          .map((x) => x.replace(/^Bearer /i, ''))
          .filter((x) => x.length > 8)
        const forward = (entry.forward = redactor(secrets, (e) => entry.emit?.(e)))
        const provider = host.provider || require('./' + definitions[index].driver + '.cjs')
        driver = entry.driver = provider.start(
          { ...o, images: undefined, endpoint: connection, resume: session?.resume },
          forward
        )
      }
      if (!done) await driver.send({ prompt: o.prompt, images, content, instant: o.instant })
    }
    if (!done)
      Promise.resolve()
        .then(dispatch)
        .catch((error) => {
          const text = 'Could not start the provider turn. Check your CLI and sign-in.'
          if (!(error instanceof ProviderError)) return finish('Failed', text)
          entry.forward({ event: 'complete', step: 'Failed', error: error.message })
        })
    return {
      finished,
      metrics: meter.snapshot,
      respond: (id, p) => driver.respond(id, p),
      steer: (prompt) => driver?.steer?.(prompt),
      cancel() {
        if (done) return
        try {
          driver?.interrupt()
        } finally {
          finish('Stopped')
        }
      }
    }
  }
  return {
    run,
    drop,
    /** Closes the idle sessions of one provider, so that nothing keeps its CLI open. */
    release,
    close() {
      for (const id of idle.keys()) drop(id)
    }
  }
}
module.exports = { pool }
