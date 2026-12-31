<script lang="ts">
  import { cubicOut } from 'svelte/easing'
  import { prefersReducedMotion, Tween } from 'svelte/motion'
  import { grain, prepare, resolve } from './pixels'

  let {
    parts,
    mark = null,
    rows = 6,
    step = 7
  }: {
    /** Shares from 0 to 1, left to right. What they leave free stays dark. */
    parts: { value: number; color: string }[]
    mark?: number | null
    rows?: number
    step?: number
  } = $props()
  let canvas = $state<HTMLCanvasElement>()
  let width = $state(0)
  const height = $derived(rows * step)
  const values = $derived(parts.map((part) => part.value))
  const shown = new Tween<number[]>([], {
    easing: cubicOut,
    // Bars grow from the left, and one more part starts from nothing.
    interpolate: (from, to) => (t) =>
      to.map((value, i) => (from[i] ?? 0) + (value - (from[i] ?? 0)) * t)
  })
  $effect(() => {
    void shown.set(values, { duration: prefersReducedMotion.current ? 0 : 650 })
  })
  $effect(() => {
    if (!canvas || !width) return
    const context = prepare(canvas, width, height)
    const colors = parts.map((part) => resolve(canvas!, part.color))
    const empty = resolve(canvas, 'var(--foreground)')
    const columns = Math.max(1, Math.floor(width / step))
    const dot = step - 2
    const ends: number[] = []
    for (const value of shown.current) ends.push((ends.at(-1) ?? 0) + value)
    const line = mark === null ? -1 : Math.round(mark * (columns - 1))
    for (let x = 0; x < columns; x++)
      for (let y = 0; y < rows; y++) {
        const near = grain(x, y)
        if (Math.abs(x - line) <= 1 && line >= 0) {
          if (x !== line) continue
          context.globalAlpha = 1
          context.fillStyle = empty
        } else {
          // Edges dissolve over a few columns. A full or empty bar has no edge.
          const at = (x + 0.5) / columns
          const soft = at + (near - 0.5) * (4 / columns)
          const index = ends.findIndex((end) => end > 0 && (end >= 0.999 ? at : soft) < end)
          context.globalAlpha = index < 0 ? 0.07 : 0.62 + near * 0.38
          context.fillStyle = index < 0 ? empty : colors[index]
        }
        context.fillRect(x * step, y * step + 1, dot, dot)
      }
  })
</script>

<div class="w-full" style:height="{height}px" bind:clientWidth={width} aria-hidden="true">
  <canvas bind:this={canvas} class="block size-full"></canvas>
</div>
