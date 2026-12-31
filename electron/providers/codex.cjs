const { embeds } = require('../agent/orchestration.cjs')
const { wire } = require('./wire.cjs')
const { reason } = require('./errors.cjs')
const { items, clip, file, questions, answers } = require('./items.cjs')
/**
 * Said with a message, because a thread keeps the developer instructions it started with until it is
 * compacted, and a plan that is approved goes on in the same thread. The sandbox enforces it.
 */
const accessNote = (access) =>
  access === 'plan'
    ? 'Access for this turn is Plan. Inspect and plan only. Do not modify files or run mutating tools.'
    : `Access for this turn is ${{ ask: 'Ask', edits: 'Auto edit', full: 'Full' }[access || 'ask']}. An earlier plan-only instruction no longer applies.`
const textInput = (text) => ({ type: 'text', text, text_elements: [] })
function files(changes = []) {
  return changes.slice(0, 100).map((x) => file(x.path, x.diff, x.kind?.type || 'update'))
}
function start(o, sink) {
  const view = items(sink)
  const { item, delta, map } = view
  let threadId,
    turnId,
    active = false,
    noted = false,
    failure
  const cli = wire(o, ['app-server'], sink, receive)
  const [sandbox, approvalPolicy] = {
    plan: ['read-only', 'never'],
    ask: ['read-only', 'untrusted'],
    edits: ['workspace-write', 'on-request'],
    full: ['danger-full-access', 'never']
  }[o.access || 'ask']
  async function init() {
    await cli.rpc('initialize', {
      clientInfo: { name: 'hwork', title: 'hwork', version: '1.0.0' },
      capabilities: { experimentalApi: true }
    })
    cli.notify('initialized', {})
    const params = {
      cwd: o.folder,
      sandbox,
      approvalPolicy,
      model: o.model || undefined,
      ...(o.resume ? { threadId: o.resume, excludeTurns: true } : { ephemeral: !!o.task }),
      developerInstructions: embeds,
      ...(o.endpoint
        ? {
            config: {
              mcp_servers: { hwork: { url: o.endpoint.url, http_headers: o.endpoint.headers } }
            }
          }
        : {})
    }
    const result = await cli.rpc(o.resume ? 'thread/resume' : 'thread/start', params)
    threadId = result.thread.id
    sink({ event: 'session', id: threadId })
  }
  function native(x, done) {
    const { id, type } = x
    if (typeof id !== 'string') return
    const status =
      x.status === 'declined'
        ? 'declined'
        : x.status === 'failed' || x.success === false
          ? 'failed'
          : done
            ? 'done'
            : 'running'
    const put = (kind, fields) => item(id, kind, fields, status)
    const prev = map.get(id)
    if (type === 'agentMessage' || type === 'plan')
      put('text', { text: clip(x.text || prev?.text, 500000) })
    else if (type === 'reasoning')
      put('reasoning', { text: clip(x.summary?.join('\n') || x.content?.join('\n') || prev?.text) })
    else if (type === 'commandExecution')
      put('command', {
        command: x.command,
        cwd: x.cwd,
        output: clip(x.aggregatedOutput || prev?.output),
        exitCode: x.exitCode ?? null
      })
    else if (type === 'fileChange') put('edit', { files: files(x.changes) })
    else if (type === 'webSearch') put('search', { query: x.query || x.action?.query || '' })
    else if (['mcpToolCall', 'dynamicToolCall', 'functionCallOutput'].includes(type))
      put('tool', {
        server: x.server || x.namespace || '',
        name: x.tool || x.name,
        input: clip(x.arguments),
        output: clip(x.error || x.result || x.contentItems || x.output)
      })
    else if (type === 'collabAgentToolCall' || type === 'subAgentActivity')
      put('subagent', {
        title: x.tool || x.kind,
        text: clip(x.prompt || x.agentsStates || x.agentPath)
      })
    else if (type === 'imageGeneration' && done && x.savedPath)
      put('text', { text: '![Generated image](<' + x.savedPath + '>)' })
    else if (type === 'imageView' && done)
      put('tool', {
        server: '',
        name: 'view_image',
        input: JSON.stringify({ path: x.path }),
        output: ''
      })
    else if (type === 'contextCompaction' && done) view.notice('Context compacted.')
  }
  function request(id, method, p) {
    if (method === 'item/tool/requestUserInput') {
      const list = questions(p.questions)
      return view.ask(
        id,
        { kind: 'question', title: 'Input requested', questions: list, options: [] },
        (r) =>
          cli.reply(id, {
            answers: Object.fromEntries(list.map((q) => [q.id, { answers: answers(r, q) }]))
          })
      )
    }
    if (method === 'mcpServer/elicitation/request') {
      // hwork asks for its own tools, per resource, and sends no elicitations.
      if (o.endpoint && p.serverName === 'hwork')
        return cli.reply(id, { action: 'accept', content: null, _meta: null })
      return view.ask(id, { title: 'Allow ' + p.serverName + '?', detail: clip(p.message) }, (r) =>
        cli.reply(id, {
          action: r.option === 'once' ? 'accept' : 'decline',
          content: null,
          _meta: null
        })
      )
    }
    if (!method.endsWith('/requestApproval')) return cli.reject(id)
    const permission = method === 'item/permissions/requestApproval'
    const respond = (r) => {
      const allow = r.option === 'once'
      cli.reply(
        id,
        permission
          ? { scope: 'turn', permissions: allow ? p.permissions : {} }
          : { decision: allow ? 'accept' : 'decline' }
      )
    }
    if (o.access === 'plan') return respond({})
    view.ask(
      id,
      {
        title: permission
          ? 'Grant permissions for this turn?'
          : p.command
            ? 'Run command?'
            : 'Allow file changes?',
        detail: clip(permission ? p.permissions : p.reason || p.grantRoot || p.cwd),
        command: p.command,
        files: map.get(p.itemId)?.files
      },
      respond
    )
  }
  function receive({ method, id, params: p = {} }) {
    if (method === 'account/rateLimits/updated') return sink({ event: 'limits', raw: p })
    if (
      !active ||
      !threadId ||
      (p.threadId && p.threadId !== threadId) ||
      (turnId && p.turnId && p.turnId !== turnId)
    ) {
      if (id != null) cli.reject(id)
      return
    }
    if (id != null) return request(id, method, p)
    const key = p.itemId
    switch (method) {
      case 'turn/started':
        turnId = p.turn.id
        break
      case 'item/started':
      case 'item/completed':
        native(p.item, method === 'item/completed')
        break
      case 'item/agentMessage/delta':
      case 'item/plan/delta':
        delta(key, 'text', p.delta)
        break
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        delta(key, 'reasoning', p.delta)
        break
      case 'item/commandExecution/outputDelta':
        delta(key, 'command', p.delta)
        break
      case 'item/fileChange/patchUpdated':
        item(key, 'edit', { files: files(p.changes) })
        break
      case 'item/mcpToolCall/progress':
        item(key, 'tool', { output: clip(p.message) })
        break
      case 'turn/diff/updated': {
        if (!p.diff || [...map.values()].some((x) => x.kind === 'edit' && x.id !== 'turn-diff')) break
        const changes = clip(p.diff, 180000)
          .split(/(?=^diff --git )/m)
          .slice(0, 100)
          .map((diff) =>
            file(
              diff.match(/^\+\+\+ b\/(.*)$/m)?.[1] || diff.match(/^--- a\/(.*)$/m)?.[1] || 'Workspace',
              diff,
              diff.includes('new file mode')
                ? 'add'
                : diff.includes('deleted file mode')
                  ? 'delete'
                  : 'update'
            )
          )
        item('turn-diff', 'edit', { files: changes }, 'done')
        break
      }
      case 'turn/plan/updated':
        item('plan', 'plan', {
          steps: p.plan.map((s) => ({
            text: s.step,
            status: { completed: 'done', inProgress: 'running' }[s.status] || 'pending'
          }))
        })
        break
      case 'serverRequest/resolved':
        sink({ event: 'request-closed', id: p.requestId })
        break

      case 'thread/tokenUsage/updated': {
        const u = p.tokenUsage.last
        sink({
          event: 'usage',
          context: { used: u.totalTokens, size: p.tokenUsage.modelContextWindow },
          usage: {
            input: u.inputTokens,
            output: u.outputTokens,
            cached_input_tokens: u.cachedInputTokens,
            cache_write_input_tokens: u.cacheWriteInputTokens,
            reasoning_output_tokens: u.reasoningOutputTokens
          }
        })
        break
      }
      case 'error':
        if (!p.willRetry && (!p.turnId || !turnId || p.turnId === turnId)) failure = p.error
        break
      case 'turn/completed': {
        if (turnId && turnId !== p.turn.id) return
        active = false
        const step = { completed: 'Done', interrupted: 'Stopped' }[p.turn.status] || 'Failed'
        sink({
          event: 'complete',
          step,
          error:
            step === 'Failed'
              ? reason(p.turn.error || failure, 'Codex could not complete the turn. Check CLI access.')
              : ''
        })
        break
      }
    }
  }
  return {
    get closed() {
      return cli.closed
    },
    close: cli.close,
    respond: view.respond,
    async send({ prompt, images = [] }) {
      view.reset()
      turnId = null
      failure = null
      active = true
      if (!threadId) await init()
      if (cli.closed) return
      const { turn } = await cli.rpc('turn/start', {
        threadId,
        input: [textInput(prompt), ...images.map(({ url }) => ({ type: 'image', url }))],
        effort: o.effort || undefined,
        ...(noted
          ? {}
          : {
              additionalContext: {
                hwork_access: { kind: 'application', value: accessNote(o.access) }
              }
            })
      })
      noted = true
      if (active) turnId = turn.id
    },
    async steer(text) {
      if (!turnId || !active) return false
      try {
        await cli.rpc('turn/steer', { threadId, expectedTurnId: turnId, input: [textInput(text)] })
        return true
      } catch {
        return false
      }
    },
    interrupt() {
      if (turnId) cli.rpc('turn/interrupt', { threadId, turnId }).catch(() => {})
    }
  }
}
module.exports = { start }
