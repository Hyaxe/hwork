import { app } from '$lib/app/app.svelte'
import { sourceOf } from './media'

/** `url` is set when the picture is on screen already, so both show the same version of the file. */
export type Shown = { href: string; alt: string; base?: string; url?: string }

/** Address the page loads a picture, video or sound from. */
export function urlOf(href: string, base = '', stamp = '', thread = app.thread?.id ?? '') {
  const source = sourceOf(href, base)
  if (!source) return ''
  if ('url' in source) return source.url
  const query = new URLSearchParams({ thread, path: source.path })
  // An agent can write the same file again. A new message then asks for it again.
  if (stamp) query.set('v', stamp)
  return '/media?' + query
}

/** The large view over the window. */
class Viewer {
  items = $state.raw<Shown[]>([])
  index = $state(0)
  get current(): Shown | undefined {
    return this.items[this.index]
  }
  show(items: Shown[], index: number, thread?: string) {
    const stamp = Date.now().toString(36)
    this.items = items.map((item) => ({
      ...item,
      url: item.url ?? urlOf(item.href, item.base, stamp, thread)
    }))
    this.index = Math.max(0, index)
  }
  step(by: number) {
    this.index = (this.index + by + this.items.length) % this.items.length
  }
  close() {
    this.items = []
  }
}
export const viewer = new Viewer()
