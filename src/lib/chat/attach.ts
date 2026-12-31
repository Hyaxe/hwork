import { app } from '$lib/app/app.svelte'
import { pack, type Snippet } from '$lib/chat/snippet'

/** Attaches text to the message being written in the current thread. */
export function attachToChat(...snippets: Snippet[]) {
  const text = snippets.map(pack).filter(Boolean).join('\n\n')
  return text ? app.insert(text) : undefined
}
