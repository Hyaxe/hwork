const { randomUUID } = require('node:crypto')
/** Pictures that tools return are for the model. Their data has no place in the timeline. */
const bare = (key, value) =>
  key === 'data' && typeof value === 'string' && value.length > 1000 ? '[picture]' : value
const clip = (x, n = 64000) => (typeof x === 'string' ? x : JSON.stringify(x ?? '', bare)).slice(0, n)
function file(path, diff, change = 'update') {
  diff = clip(diff, 120000)
  return {
    path,
    change,
    diff,
    added: (diff.match(/^\+(?!\+\+)/gm) || []).length,
    removed: (diff.match(/^-(?!--)/gm) || []).length
  }
}
function patch(path, before, after) {
  const lines = (text, prefix) =>
    text == null || text === ''
      ? ''
      : clip(text)
          .split('\n')
          .map((s) => prefix + s)
          .join('\n') + '\n'
  return file(
    path,
    lines(before, '-') + lines(after, '+'),
    before == null ? 'add' : after == null ? 'delete' : 'update'
  )
}
function questions(list) {
  return list.map((q, i) => ({
    id: q.id || String(i),
    header: q.header || '',
    text: q.question || q.text,
    multi: !!q.multiSelect,
    options: (q.options || []).map((x) => ({ label: x.label, detail: x.description || '' }))
  }))
}
function answers(p, q) {
  const a = p.answers?.[q.id] ?? []
  return (Array.isArray(a) ? a : [a]).map(String)
}
function items(sink) {
  const map = new Map(),
    pending = new Map()
  function item(id, kind, fields = {}, status = 'running') {
    const value = { ...map.get(id), id, kind, ...fields, status }
    map.set(id, value)
    sink({ event: 'item', item: { ...value } })
  }
  function delta(id, kind, text) {
    if (!text) return
    const field = kind === 'command' ? 'output' : 'text'
    if (!map.has(id)) item(id, kind, { [field]: '' })
    const target = map.get(id)
    const value = clip(
      text,
      Math.max(0, (kind === 'command' ? 64000 : 500000) - (target[field]?.length || 0))
    )
    if (!value) return
    target[field] = (target[field] || '') + value
    sink({ event: 'delta', item: id, text: value })
  }
  function ask(id, request, answer) {
    pending.set(id, answer)
    sink({
      event: 'request',
      request: {
        id,
        title: 'Approve this action?',
        detail: '',
        kind: 'approval',
        options: [
          { id: 'once', label: 'Allow once', tone: 'primary' },
          { id: 'deny', label: 'Deny', tone: 'danger' }
        ],
        ...request
      }
    })
  }
  function tool(id, name, input = {}, status = 'running', output, folder) {
    const data = output == null ? {} : { output: clip(output) }
    if (/^(bash|shell|powershell|terminal)$/i.test(name))
      item(
        id,
        'command',
        {
          command: input.command || name,
          cwd: input.cwd || folder,
          output: '',
          exitCode: null,
          ...data
        },
        status
      )
    else if (/^(edit|write|multiedit)$/i.test(name))
      item(
        id,
        'edit',
        {
          files: (input.edits || [input]).map((x) =>
            patch(
              input.file_path || input.filePath || '',
              x.old_string ?? x.oldString,
              x.new_string ?? x.newString ?? x.content
            )
          )
        },
        status
      )
    else if (/^(agent|task)$/i.test(name))
      item(
        id,
        'subagent',
        { title: input.description || name, text: clip(output || input.prompt) },
        status
      )
    else if (/^(websearch|web_search)$/i.test(name))
      item(id, 'search', { query: input.query || '' }, status)
    else if (/^todowrite$/i.test(name))
      item(
        id,
        'plan',
        {
          steps: (input.todos || []).map((t) => ({
            text: t.content,
            status: { completed: 'done', in_progress: 'running' }[t.status] || 'pending'
          }))
        },
        status
      )
    else {
      const [, server, method] = /^mcp__(.+?)__(.+)$/.exec(name) || []
      item(
        id,
        'tool',
        { server: server || '', name: method || name, input: clip(input), output: '', ...data },
        status
      )
    }
  }
  return {
    item,
    delta,
    tool,
    map,
    ask,
    respond(id, p) {
      const fn = pending.get(id)
      if (!fn) throw Error('Request expired.')
      fn(p)
      pending.delete(id)
    },
    reset() {
      map.clear()
      pending.clear()
    },
    notice: (text) => item(randomUUID(), 'notice', { level: 'info', text: clip(text) }, 'done')
  }
}
module.exports = { items, clip, file, patch, questions, answers }
