import { app } from '$lib/app/app.svelte'
import { attachToChat } from '$lib/chat/attach'
import { languageOf } from '$lib/code/highlight'

/** The form the composer uses for a mentioned file. */
export const mentionOf = (path: string) => '@' + (/\s/.test(path) ? '"' + path + '"' : path)

export const mentionPath = (path: string) => app.insert(mentionOf(path) + ' ')

/** Attaches the quoted lines of a file, so the message makes sense if the file changes later. */
export function mentionCode(path: string, quoted: string, from: number, to: number, removed = false) {
  const lines = from >= to ? 'line ' + from : 'lines ' + from + '-' + to
  return attachToChat({
    kind: 'code',
    title: path + ', ' + lines + (removed ? ' (removed)' : ''),
    lang: languageOf(path) ?? 'text',
    text: quoted
  })
}
