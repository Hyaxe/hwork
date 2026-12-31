const { wire } = require('./wire.cjs')
const { reason } = require('./errors.cjs')
const { randomUUID } = require('node:crypto')
const { items, clip, questions, answers, file } = require('./items.cjs')
function start(o, sink) {
  const mode = { plan: 'plan', ask: 'default', edits: 'acceptEdits', full: 'bypassPermissions' }[
    o.access || 'ask'
  ]
  const args = [
    '-p',
    '--verbose',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--permission-prompt-tool',
    'stdio',
    '--permission-mode',
    mode
  ]
  // Claude keeps the text a session began with, and takes a newer one when it compacts.
  if (o.instructions) args.push('--append-system-prompt', o.instructions)
  if (o.resume) args.push('--resume', o.resume)
  if (o.model) args.push('--model', o.model)
  if (o.effort) args.push('--effort', o.effort)
  const env = {}
  if (o.endpoint) {
    const headers = {}
    for (const [i, [key, value]] of Object.entries(o.endpoint.headers).entries()) {
      const variable = 'HWORK_MCP_HEADER_' + i
      env[variable] = value
      headers[key] = '${' + variable + '}'
    }
    args.push(
      '--mcp-config',
      JSON.stringify({ mcpServers: { hwork: { type: 'http', url: o.endpoint.url, headers } } })
    )
  }
  const view = items(sink)
  const { item, delta, map } = view
  let message,
    active = false,
    session,
    latestUsage
  const finalBlocks = new Set()
  const cli = wire(o, args, sink, receive, env)
  function permission({ request_id: id, request: r }) {
    const respond = (response) =>
      cli.write({
        type: 'control_response',
        response: { subtype: 'success', request_id: id, response }
      })
    const deny = () => respond({ behavior: 'deny', message: 'Permission declined.' })
    if (r.subtype !== 'can_use_tool') return deny()
    const { tool_name: name, input } = r
    const allow = (updatedInput) => respond({ behavior: 'allow', updatedInput })
    if (name === 'AskUserQuestion') {
      const list = questions(input.questions)
      return view.ask(
        id,
        { kind: 'question', title: 'Input requested', options: [], questions: list },
        (p) => {
          if (p.option === 'deny') return deny()
          allow({
            ...input,
            answers: Object.fromEntries(list.map((q) => [q.text, answers(p, q).join(', ')]))
          })
        }
      )
    }
    // hwork asks for its own tools, per resource, and the relay limits what a plan can call.
    if (o.endpoint && name.startsWith('mcp__hwork__')) return allow(input)
    if (o.access === 'plan') return deny()
    view.ask(
      id,
      {
        title: 'Allow ' + name + '?',
        command: input.command,
        // The command has its own field. Repeated here it could push other parameters past the limit.
        detail: clip({ ...input, command: undefined }),
        files: map.get(r.tool_use_id)?.files
      },
      (p) => (p.option === 'once' ? allow(input) : deny())
    )
  }
  function stream(e) {
    if (e.type === 'message_start') message = e.message.id
    const id = message + ':' + e.index
    const b = e.content_block,
      d = e.delta
    if (b?.type === 'text') item(id, 'text', { text: b.text || '' })
    if (b?.type === 'thinking') item(id, 'reasoning', { text: b.thinking || '' })
    if (d?.type === 'text_delta') delta(id, 'text', d.text)
    if (d?.type === 'thinking_delta') delta(id, 'reasoning', d.thinking)
    if (e.type === 'content_block_stop' && map.has(id)) item(id, map.get(id).kind, {}, 'done')
  }
  function assistant(m) {
    if (m.usage) latestUsage = m.usage
    for (const [i, b] of m.content.entries()) {
      let key = (m.id || message) + ':' + i
      if (b.type === 'tool_use') view.tool(b.id, b.name, b.input, 'running', null, o.folder)
      if (b.type === 'text' || b.type === 'thinking') {
        const kind = b.type === 'text' ? 'text' : 'reasoning'
        const text = b.text || b.thinking || ''
        const streamed = [...map.values()].find(
          (x) =>
            !finalBlocks.has(x.id) &&
            x.id.startsWith((m.id || message) + ':') &&
            x.kind === kind &&
            x.text === text
        )
        if (streamed) key = streamed.id
        else if (map.has(key)) key = randomUUID()
        finalBlocks.add(key)
        item(key, kind, { text: clip(text, 500000) }, 'done')
      }
    }
  }
  function result(b, raw) {
    const id = b.tool_use_id,
      prior = map.get(id)
    if (!prior) return
    const output = clip(Array.isArray(b.content) ? b.content.map((x) => x.text).join('\n') : b.content)
    const fields = {}
    if (prior.kind === 'command') {
      fields.output = output
      fields.exitCode = raw?.exitCode ?? (b.is_error ? null : 0)
    } else if (prior.kind === 'subagent') fields.text = output
    else if (prior.kind === 'edit' && raw?.structuredPatch?.length) {
      fields.files = [
        file(
          raw.filePath || prior.files[0].path,
          raw.structuredPatch
            .map(
              (h) =>
                '@@ -' +
                h.oldStart +
                ',' +
                h.oldLines +
                ' +' +
                h.newStart +
                ',' +
                h.newLines +
                ' @@\n' +
                h.lines.join('\n')
            )
            .join('\n')
        )
      ]
    } else if (prior.kind === 'tool') fields.output = output
    item(id, prior.kind, fields, b.is_error ? 'failed' : 'done')
  }
  function receive(e) {
    if (!active) return
    if (e.session_id && e.session_id !== session) {
      session = e.session_id
      sink({ event: 'session', id: session })
    }
    if (cli.closed) return
    if (e.type === 'control_request') return permission(e)
    if (e.type === 'control_cancel_request') return sink({ event: 'request-closed', id: e.request_id })
    if (e.parent_tool_use_id && map.has(e.parent_tool_use_id) && e.type === 'assistant') {
      const text = e.message.content
        .map((b) => b.text || b.name)
        .filter(Boolean)
        .join('\n')
      return item(e.parent_tool_use_id, 'subagent', { text: clip(text) })
    }
    if (e.type === 'stream_event' && !e.parent_tool_use_id) stream(e.event)
    if (e.type === 'assistant') assistant(e.message)
    if (e.type === 'user' && Array.isArray(e.message.content))
      for (const b of e.message.content) if (b.type === 'tool_result') result(b, e.tool_use_result)
    if (e.type === 'rate_limit_event') sink({ event: 'limits', raw: e })
    if (e.type === 'result') {
      active = false
      const m = Object.values(e.modelUsage || {})[0]
      const usage = latestUsage || e.usage
      sink({
        event: 'usage',
        raw: e,
        usage: e.usage,
        context: {
          used:
            (usage?.input_tokens || 0) +
            (usage?.cache_read_input_tokens || 0) +
            (usage?.cache_creation_input_tokens || 0),
          size: m?.contextWindow
        }
      })
      if (!e.is_error && e.result && ![...map.values()].some((x) => x.kind === 'text'))
        item('result', 'text', { text: clip(e.result, 500000) }, 'done')
      const failed = e.is_error || e.subtype !== 'success'
      sink({
        event: 'complete',
        step: failed ? 'Failed' : 'Done',
        error: failed
          ? reason(e.result || e.errors?.[0], 'Claude could not complete this turn. Check CLI access.')
          : ''
      })
    }
  }
  return {
    get closed() {
      return cli.closed
    },
    close: cli.close,
    respond: view.respond,
    send({ prompt, content }) {
      view.reset()
      finalBlocks.clear()
      latestUsage = null
      active = true
      message = randomUUID()
      cli.write({
        type: 'user',
        session_id: session || o.resume || '',
        parent_tool_use_id: null,
        message: { role: 'user', content: content || prompt }
      })
    },
    steer: () => false,
    interrupt() {
      cli.write({
        type: 'control_request',
        request_id: randomUUID(),
        request: { subtype: 'interrupt' }
      })
    }
  }
}
module.exports = { start }
