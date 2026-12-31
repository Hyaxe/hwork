const { wire } = require('./wire.cjs')
const { items, clip, patch, file } = require('./items.cjs')

const { definitions, names, launchModes } = require('./registry.cjs')
const { ProviderError, reason } = require('./errors.cjs')
const { ahead } = require('../agent/instructions.cjs')

function start(o, sink, env) {
  const agent = definitions[o.index]
  if (agent.registry && !launchModes.includes(o.launchMode))
    throw new ProviderError('Choose the ACP launch arguments in Settings.')
  const args = agent.registry
    ? o.launchMode.startsWith('stdio')
      ? []
      : o.launchMode.split(' ')
    : (agent.args?.(o.access) ?? ['acp'])
  const cli = wire(o, args, sink, receive, env)
  let imagesAllowed = false
  const view = items(sink)
  const { item, map, delta } = view
  let sessionId,
    active = false,
    block = 0,
    used = 0,
    // OpenCode reads them from the tool server. Nothing says that the other agents do.
    told = agent.tells === 'tools' && !!o.endpoint,
    last
  async function init() {
    const hello = await cli.rpc('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      _meta: agent.initializeMeta,
      clientInfo: { name: 'hwork', version: '1.0' }
    })
    const caps = hello.agentCapabilities || {}
    imagesAllowed = o.index === 2 || !!caps.promptCapabilities?.image
    const auth = agent.auth?.()
    if (agent.eager || (auth && hello.authMethods?.some((method) => method.id === auth)))
      await cli.rpc('authenticate', { methodId: auth })
    const resume = caps.sessionCapabilities?.resume
    if (o.resume && !caps.loadSession && !resume)
      throw new ProviderError('This agent cannot resume the saved session. Start a fresh session.')
    const method = !o.resume
      ? 'session/new'
      : resume && (agent.resume || !caps.loadSession)
        ? 'session/resume'
        : 'session/load'
    const mcpServers =
      o.endpoint && (o.index === 2 || caps.mcpCapabilities?.http)
        ? [
            {
              type: 'http',
              name: 'hwork',
              url: o.endpoint.url,
              headers: Object.entries(o.endpoint.headers).map(([name, value]) => ({ name, value }))
            }
          ]
        : []
    const result = await cli.rpc(method, {
      cwd: o.folder,
      mcpServers,
      sessionId: o.resume || undefined
    })
    if (o.resume && result.sessionId && result.sessionId !== o.resume)
      throw new ProviderError('The agent returned a different session.')
    sessionId = o.resume || result.sessionId
    sink({ event: 'session', id: sessionId })
    if (cli.closed) return
    let options = result.configOptions || []
    const set = async (configId, value) => {
      const reply = await cli.rpc('session/set_config_option', { sessionId, configId, value })
      options = reply?.configOptions ?? options
    }
    const mode = options.find((x) => x.id === 'mode' || x.category === 'mode')
    const advertised = result.modes?.availableModes || []
    const plan =
      advertised.some((m) => m.id === 'plan') || mode?.options?.some((m) => m.value === 'plan')
    if (agent.autopilot) await set('autopilot', o.access === 'full' ? 'on' : 'off')
    if (o.access === 'plan' && !plan && o.index !== 2)
      throw new ProviderError('This agent did not advertise a read-only Plan mode. No prompt was sent.')
    const target = o.access === 'plan' && plan ? 'plan' : agent.mode?.(o.access)
    if (target) {
      if (mode) await set(mode.id, target)
      else await cli.rpc('session/set_mode', { sessionId, modeId: target })
    }
    // OpenCode reports the model of its settings here, not the one the resumed session still uses.
    const stale = agent.portable && !!o.resume
    let modelId = o.model
    if (agent.backend && modelId?.includes(':')) {
      const split = modelId.indexOf(':')
      await set('provider', modelId.slice(0, split))
      modelId = modelId.slice(split + 1)
    }
    const model = options.find((x) => x.id === 'model' || x.category === 'model')
    const legacyEffort = agent.legacyEffort && o.effort && !model
    if (legacyEffort && !modelId) modelId = result.models?.currentModelId
    if (legacyEffort && !modelId) throw new ProviderError('Choose a Grok model before setting effort.')
    if (legacyEffort && modelId)
      await cli.rpc('session/set_model', { sessionId, modelId, _meta: { reasoningEffort: o.effort } })
    else if (modelId && (stale || (model?.currentValue ?? result.models?.currentModelId) !== modelId)) {
      if (model || agent.autopilot || agent.backend) await set(model?.id ?? 'model', modelId)
      else await cli.rpc('session/set_model', { sessionId, modelId })
    }
    require('./catalog.cjs').remember(o, result, options, modelId)
    if (o.effort && !legacyEffort) {
      const effort = options.find(
        (x) =>
          x.category === 'thought_level' ||
          ['variant', 'effort', 'effortLevel', 'reasoningEffort', 'reasoning_effort'].includes(x.id)
      )
      if (effort) await set(effort.id, o.effort)
      else if (o.index !== 2) throw new ProviderError('This model did not advertise an effort option.')
    }
  }
  function tool(u) {
    const id = u.toolCallId,
      prev = map.get(id)
    const status = { completed: 'done', failed: 'failed' }[u.status] || 'running'
    const input = u.rawInput || {},
      title = u.title || prev?.name || u.kind
    const output = clip(
      u.content
        ?.filter((c) => c.type === 'content')
        .map((c) => c.content.text)
        .join('\n') ||
        u.rawOutput?.output ||
        u.rawOutput ||
        prev?.output
    )
    const files = u.content
      ?.filter((c) => c.type === 'diff')
      .map((c) => patch(c.path, c.oldText, c.newText))
    const kind = u.kind || prev?.kind
    if (files?.length || kind === 'edit' || kind === 'delete') {
      const path = input.filePath || u.locations?.[0]?.path || ''
      item(
        id,
        'edit',
        {
          files: files?.length
            ? files
            : prev?.files || [
                input.oldString != null || input.content != null
                  ? patch(path, input.oldString, input.newString ?? input.content)
                  : file(path, input.diff || '', kind === 'delete' ? 'delete' : 'update')
              ]
        },
        status
      )
    } else if (kind === 'execute' || kind === 'command')
      item(
        id,
        'command',
        {
          command: input.command || input.CommandLine || input.command_line || prev?.command || title,
          cwd: input.workdir || prev?.cwd || o.folder,
          output,
          exitCode: u.rawOutput?.metadata?.exit ?? u.rawOutput?.exitCode ?? null
        },
        status
      )
    else if (kind === 'search')
      item(id, 'search', { query: input.query || input.pattern || prev?.query || title }, status)
    else if (kind === 'subagent' || /^(task|agent)\b/i.test(title))
      item(
        id,
        'subagent',
        { title: title || prev?.title, text: output || input.description || '' },
        status
      )
    else
      item(
        id,
        'tool',
        {
          name: title || 'Tool',
          server: title?.startsWith('hwork') ? 'hwork' : '',
          input: u.rawInput ? clip(input) : prev?.input || '',
          output
        },
        status
      )
  }
  function receive({ id, method, params: p = {} }) {
    if (!active || p.sessionId !== sessionId) {
      if (id != null) cli.reject(id)
      return
    }
    if (method === 'session/request_permission') {
      const options = p.options
        .filter((x) => ['allow_once', 'reject_once'].includes(x.kind))
        .map((x) => ({
          id: x.optionId,
          label: x.name,
          tone: x.kind.startsWith('reject') ? 'danger' : 'primary'
        }))
      const answer = (optionId) =>
        cli.reply(id, {
          outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' }
        })
      if (o.access === 'plan' || !options.length) return answer()
      if (!options.some((x) => x.tone === 'danger'))
        options.push({ id: 'hwork-cancel', label: 'Cancel', tone: 'danger' })
      const allow = p.options.find((x) => x.kind === 'allow_once')
      if (allow && (o.access === 'full' || (o.access === 'edits' && p.toolCall.kind === 'edit')))
        return answer(allow.optionId)
      return view.ask(
        id,
        {
          title: p.toolCall.title || 'Allow tool?',
          detail: clip(p.toolCall.rawInput),
          command: p.toolCall.rawInput?.command || p.toolCall.rawInput?.CommandLine,
          files: map.get(p.toolCall.toolCallId)?.files,
          options
        },
        (r) =>
          answer(
            p.options.some(
              (x) => x.optionId === r.option && ['allow_once', 'reject_once'].includes(x.kind)
            )
              ? r.option
              : undefined
          )
      )
    }
    if (id != null) return cli.reject(id)
    if (method !== 'session/update') return
    const u = p.update
    const type = u.sessionUpdate
    if (type === 'usage_update') {
      // A context that shrinks this much was compacted, and the instructions may be gone with it.
      if (u.used < used * 0.6 && agent.tells !== 'tools') told = false
      used = u.used
      sink({ event: 'usage', context: { used: u.used, size: u.size } })
    }
    if (type === 'agent_message_chunk' || type === 'agent_thought_chunk') {
      const kind = type === 'agent_message_chunk' ? 'text' : 'reasoning'
      if (last !== kind) block++
      last = kind
      delta(kind + block, kind, u.content.text)
    } else if (type === 'tool_call' || type === 'tool_call_update') {
      last = null
      tool(u)
    } else if (type === 'plan')
      item('plan', 'plan', {
        steps: u.entries.map((x) => ({
          text: x.content,
          status: { completed: 'done', in_progress: 'running' }[x.status] || 'pending'
        }))
      })
  }
  return {
    get closed() {
      return cli.closed
    },
    close: cli.close,
    respond: view.respond,
    steer: () => false,
    interrupt() {
      if (sessionId) cli.notify('session/cancel', { sessionId, _meta: agent.cancelMeta })
    },
    async send({ prompt, images = [] }) {
      view.reset()
      last = null
      if (!sessionId) await init()
      if (cli.closed) return
      if (images.length && !imagesAllowed)
        throw new ProviderError('This agent does not advertise image input.')
      active = true
      const content = [
        { type: 'text', text: (told ? '' : ahead(o.instructions)) + prompt },
        ...images.map(({ url }) => ({
          type: 'image',
          mimeType: url.slice(5, url.indexOf(';')),
          data: url.split(',')[1]
        }))
      ]
      told = true
      const result = await cli.rpc('session/prompt', { sessionId, prompt: content }, 0)
      active = false
      const u = result.usage
      if (u)
        sink({
          event: 'usage',
          usage: {
            input: u.inputTokens,
            output: u.outputTokens,
            reasoning: u.thoughtTokens,
            cache: { read: u.cachedReadTokens, write: u.cachedWriteTokens }
          }
        })
      const step =
        result.stopReason === 'end_turn'
          ? 'Done'
          : result.stopReason === 'cancelled'
            ? 'Stopped'
            : 'Failed'
      sink({
        event: 'complete',
        step,
        error:
          step === 'Failed'
            ? reason(
                result.error ?? result._meta?.error,
                names[o.index] + ' ended the turn with ' + result.stopReason + '.'
              )
            : ''
      })
    }
  }
}
module.exports = { start }
