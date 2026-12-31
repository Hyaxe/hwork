const path = require('node:path')
const { wire } = require('./wire.cjs')
const { items, clip } = require('./items.cjs')
const { reason, ProviderError } = require('./errors.cjs')
const { tools } = require('../agent/tools.cjs')
const capture = require('../agent/capture.cjs')
const { ahead } = require('../agent/instructions.cjs')
const orchestration = require('../agent/orchestration.cjs')

function start(o, sink) {
  const view = items(sink)
  const args = ['--mode', 'rpc', ...(o.resume ? ['--session', o.resume] : [])]
  if (o.access === 'plan') args.push('--no-extensions', '--no-tools')
  else args.push('--extension', path.join(__dirname, 'pi-extension.mjs'))
  const cli = wire(
    o,
    args,
    sink,
    receive,
    {
      HWORK_PI_ACCESS: o.access,
      HWORK_PI_ENDPOINT:
        o.endpoint && o.access !== 'plan'
          ? JSON.stringify({
              ...o.endpoint,
              tools: [
                ...tools,
                ...(o.orchestrate ? orchestration.tools : []),
                capture.tool(o.captures, o.access)
              ].filter(Boolean)
            })
          : ''
    },
    true
  )
  let active = false,
    ready = false,
    told = false,
    message = 0,
    error = ''
  async function init() {
    const state = await cli.rpc('get_state')
    if (!state?.sessionFile || (o.resume && state.sessionFile !== o.resume))
      throw new ProviderError('Pi did not confirm its session file.')
    sink({ event: 'session', id: state.sessionFile })
    if (cli.closed) return
    if (o.access !== 'plan') {
      const result = await cli.rpc('get_commands')
      if (!result?.commands?.some((c) => c.name === 'hwork-access'))
        throw new ProviderError('Pi did not load the hwork permission extension. No prompt was sent.')
    }
    if (o.model) {
      const slash = o.model.indexOf('/')
      if (slash < 1 || slash === o.model.length - 1)
        throw new ProviderError('Use provider/model for Pi.')
      await cli.rpc('set_model', {
        provider: o.model.slice(0, slash),
        modelId: o.model.slice(slash + 1)
      })
    }
    if (o.effort) await cli.rpc('set_thinking_level', { level: o.effort })
    ready = true
  }
  function receive(e) {
    if (e.type === 'extension_ui_request') {
      const answer = (confirmed) => cli.write({ type: 'extension_ui_response', id: e.id, confirmed })
      if (e.method === 'confirm' && active && o.access !== 'plan')
        return view.ask(e.id, { title: e.title, detail: clip(e.message) }, (r) =>
          answer(r.option === 'once')
        )
      if (['confirm', 'select', 'input', 'editor'].includes(e.method))
        cli.write({ type: 'extension_ui_response', id: e.id, cancelled: true })
      return
    }
    if (!active) return
    if (e.type === 'message_update') {
      const d = e.assistantMessageEvent
      const kind = { text_delta: 'text', thinking_delta: 'reasoning' }[d?.type]
      if (kind) view.delta(kind + message + '-' + (d.contentIndex ?? 0), kind, d.delta)
    } else if (e.type === 'message_end' && e.message?.role === 'assistant') {
      const m = e.message,
        u = m.usage
      if (m.stopReason === 'error') error = reason(m.errorMessage, 'Pi rejected the prompt.')
      if (u)
        sink({
          event: 'usage',
          raw: { model: m.provider && m.model ? m.provider + '/' + m.model : undefined },
          usage: { input: u.input, output: u.output, cache: { read: u.cacheRead, write: u.cacheWrite } }
        })
      message++
    } else if (e.type === 'tool_execution_start' || e.type === 'tool_execution_end') {
      const end = e.type === 'tool_execution_end'
      view.tool(
        e.toolCallId,
        e.toolName,
        e.args,
        end ? (e.isError ? 'failed' : 'done') : 'running',
        e.result?.content,
        o.folder
      )
    } else if (e.type === 'agent_settled') {
      active = false
      sink({ event: 'complete', step: error ? 'Failed' : e.aborted ? 'Stopped' : 'Done', error })
    }
  }
  return {
    get closed() {
      return cli.closed
    },
    close: cli.close,
    respond: view.respond,
    interrupt: () => cli.write({ type: 'abort' }),
    async steer(message) {
      if (!active) return false
      try {
        await cli.rpc('prompt', { message, streamingBehavior: 'steer' }, 0)
        return true
      } catch {
        return false
      }
    },
    async send({ prompt, images = [] }) {
      if (!ready) await init()
      if (cli.closed) return
      view.reset()
      active = true
      error = ''
      const message = (told ? '' : ahead(o.instructions)) + prompt
      told = true
      await cli.rpc(
        'prompt',
        {
          message,
          images: images.map(({ url }) => ({
            type: 'image',
            mimeType: url.slice(5, url.indexOf(';')),
            data: url.split(',')[1]
          }))
        },
        0
      )
    }
  }
}
module.exports = { start }
