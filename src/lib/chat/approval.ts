import type { Request } from '../app/types'

export type Approval = {
  /** Plain words from the agent or its CLI. */
  detail: string
  command: string
  /** Every other parameter, one per line. Nothing the action carries is left out. */
  rest: string
}

const edited = new Set([
  'file_path',
  'filePath',
  'old_string',
  'new_string',
  'oldString',
  'newString',
  'content',
  'edits'
])

/** Turns the parameters a CLI sends as JSON into something a person can read before agreeing. */
export function approval(request: Pick<Request, 'detail' | 'command' | 'files'>): Approval {
  const detail = request.detail ?? ''
  const command = request.command ?? ''
  let input: Record<string, unknown> | null = null
  if (/^\s*\{/.test(detail))
    try {
      input = JSON.parse(detail)
    } catch {
      // Cut short by the runtime, or not JSON after all. It is shown as it came.
      const cut = detail.length >= 64000 ? '\n[Too long. The rest is not shown.]' : ''
      return { detail: '', command, rest: detail + cut }
    }
  if (!input) return { detail, command, rest: '' }
  const { command: raw, description, ...others } = input
  const own = Array.isArray(raw) ? raw.join(' ') : typeof raw === 'string' ? raw : ''
  if (raw !== undefined && !own) others.command = raw
  // The files above the buttons already show what an edit changes.
  const hidden = request.files?.length ? edited : new Set<string>()
  const rest = Object.entries(others)
    .filter(([key]) => !hidden.has(key))
    .map(([key, value]) => {
      const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      return key + ':' + (text.includes('\n') ? '\n' : ' ') + text
    })
    .join('\n')
  return {
    detail: typeof description === 'string' ? description : '',
    command: command || own,
    // Two different commands would be a surprise worth seeing.
    rest:
      command && own && own !== command ? ['command: ' + own, rest].filter(Boolean).join('\n') : rest
  }
}
