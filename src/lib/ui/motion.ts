import { cubicOut } from 'svelte/easing'
import { prefersReducedMotion } from 'svelte/motion'
import * as base from 'svelte/transition'
import type { Attachment } from 'svelte/attachments'

/** Milliseconds. Small things are quick, whole panels take a little longer. */
export const time = { quick: 120, base: 170, panel: 220 }

type Params = { duration?: number; delay?: number }
const timing = ({ duration = time.base, delay = 0 }: Params = {}) =>
  prefersReducedMotion.current ? { duration: 0 } : { duration, delay, easing: cubicOut }

/** For anything that appears in place, or over other content. */
export function fade(node: Element, params?: Params) {
  return base.fade(node, timing({ duration: time.quick, ...params }))
}

/** For a block that pushes its neighbours: banners, details, tree branches and list rows. */
export function slide(node: Element, params?: Params & { axis?: 'x' | 'y' }) {
  return base.slide(node, { ...timing(params), axis: params?.axis ?? 'y' })
}

/** For new content in a column, such as a message. It never changes the layout. */
export function rise(node: Element, { y = 8, ...params }: Params & { y?: number } = {}) {
  return base.fly(node, { ...timing(params), y })
}

/** For small floating controls. */
export function pop(node: Element, params?: Params) {
  return base.scale(node, { ...timing({ duration: time.quick, ...params }), start: 0.94 })
}

/** For a screen that covers the window. */
export function cover(node: Element, params?: Params) {
  return base.scale(node, { ...timing(params), start: 0.985 })
}

/** Slides a side panel out of the window while the rest of the layout takes its place. */
export function panel(node: HTMLElement, { side }: { side: 'left' | 'right' }) {
  const width = node.offsetWidth
  const floating = getComputedStyle(node).position === 'absolute'
  return {
    ...timing({ duration: time.panel }),
    css: (_: number, u: number) =>
      floating
        ? `transform: translateX(${(side === 'left' ? -u : u) * 100}%)`
        : `margin-${side}: ${-u * width}px`
  }
}

/** Moves the rows of a keyed list to their new place. Rows can be opening, so their size is ignored. */
export function flip(_: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
  const x = from.left - to.left
  const y = from.top - to.top
  return {
    ...(x || y ? timing() : { duration: 0 }),
    css: (_: number, u: number) => `transform: translate(${u * x}px, ${u * y}px)`
  }
}

/**
 * Plays the closing animation of an overlay whose owner has already unmounted it. Call it with the
 * detached element: it returns to the page as an inert picture and leaves when the animation ends.
 */
export function farewell(node: HTMLElement) {
  if (node.isConnected || prefersReducedMotion.current) return
  node.inert = true
  node.removeAttribute('role')
  node.removeAttribute('aria-modal')
  node.setAttribute('aria-hidden', 'true')
  node.dataset.state = 'closed'
  node.dataset.leaving = ''
  document.body.append(node)
  const done = () => node.remove()
  node.addEventListener('animationend', (event) => event.target === node && done())
  setTimeout(done, 400)
}

/** Slides one highlight between the selected items of a tab list, menu or segmented control. */
export function glide(selector: string, look = 'bg-selected'): Attachment<HTMLElement> {
  return (list) => {
    const mark = document.createElement('span')
    mark.setAttribute('aria-hidden', 'true')
    mark.className = `glide rounded-md ${look}`
    list.classList.add('glide-list')
    list.prepend(mark)
    let shown = false
    function place() {
      const item = list.querySelector<HTMLElement>(selector)
      if (!item?.offsetWidth) {
        // A hidden list has no size. Appear in place next time instead of flying across.
        if (list.offsetWidth) mark.style.opacity = '0'
        shown = false
        return
      }
      if (!shown) mark.style.transition = 'none'
      mark.style.opacity = '1'
      mark.style.width = item.offsetWidth + 'px'
      mark.style.height = item.offsetHeight + 'px'
      mark.style.translate = `${item.offsetLeft}px ${item.offsetTop}px`
      if (!shown) {
        void mark.offsetWidth
        mark.style.transition = ''
      }
      shown = true
    }
    const sizes = new ResizeObserver(place)
    const watch = () => {
      sizes.disconnect()
      sizes.observe(list)
      for (const child of list.children) if (child !== mark) sizes.observe(child)
      place()
    }
    const changes = new MutationObserver((records) =>
      records.some((r) => r.type === 'childList') ? watch() : place()
    )
    changes.observe(list, {
      subtree: true,
      childList: true,
      attributeFilter: ['aria-current', 'aria-pressed', 'aria-checked', 'data-state']
    })
    watch()
    return () => {
      sizes.disconnect()
      changes.disconnect()
      mark.remove()
    }
  }
}
