export type Shortcut = 'enter' | 'mod-enter' | 'mod-enter-multiline'

export function composerRequiresModifier(sendShortcut: Shortcut, prompt: string) {
  return (
    sendShortcut === 'mod-enter' || (sendShortcut === 'mod-enter-multiline' && /[\r\n]/.test(prompt))
  )
}

type Key = Pick<
  KeyboardEvent,
  'isComposing' | 'keyCode' | 'repeat' | 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'
>

export function shouldSend(event: Key, prompt: string, shortcut: Shortcut = 'enter') {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return false
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || !prompt.trim()) return false
  return !composerRequiresModifier(shortcut, prompt) || event.ctrlKey || event.metaKey
}

export function suggestionAt(text: string, cursor: number) {
  const match = /(?:^|\s)([@/])([^\s@]{0,150})$/.exec(text.slice(0, cursor))
  if (!match || (match[1] === '/' && text.slice(0, cursor).trimStart()[0] !== '/')) return
  const start = cursor - match[2].length - 1
  if (match[1] === '/' && text.slice(0, start).trim()) return
  return { start, end: cursor, query: match[2], kind: match[1] }
}
export function insertSuggestion(text: string, range: { start: number; end: number }, item: string) {
  const prefix = text.slice(0, range.start)
  const suffix = text.slice(range.end)
  const next = prefix + item + (item && !/^\s/.test(suffix) ? ' ' : '')
  return { value: next + suffix, cursor: next.length }
}
