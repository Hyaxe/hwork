<script lang="ts">
  import { cubicOut } from 'svelte/easing'
  import { prefersReducedMotion, Tween } from 'svelte/motion'
  import { providerNames } from '$lib/app/format'
  import { fade } from '$lib/ui/motion'
  import { grain, prepare, resolve } from './pixels'
  import { amount, colorOf, scale, tickLabel, type Metric, type Point } from './usage'

  let {
    data,
    metric,
    color,
    focus = null
  }: {
    data: Point[]
    metric: Metric
    color?: string
    /** The provider to bring forward. The others dim. */
    focus?: number | null
  } = $props()
  const step = 7
  const rows = 32
  const height = rows * step
  let canvas = $state<HTMLCanvasElement>()
  let width = $state(0)
  let active = $state(-1)

  /** The provider with most use is at the bottom of every column. */
  const used = $derived.by(() => {
    const sums = new Map<number, number>()
    for (const { parts } of data)
      for (const [provider, value] of Object.entries(parts))
        sums.set(+provider, (sums.get(+provider) ?? 0) + value)
    return [...sums]
      .filter(([, sum]) => sum > 0)
      .toSorted((a, b) => b[1] - a[1])
      .map(([provider]) => provider)
  })
  const axis = $derived(scale(Math.max(0, ...data.map((point) => point.total))))
  const paint = (provider: number) => color ?? colorOf(provider)

  const grown = new Tween(0, { easing: cubicOut })
  const shape = $derived(metric + data.length + (data[0]?.key ?? ''))
  $effect(() => {
    shape
    void grown.set(0, { duration: 0 })
    void grown.set(1, { duration: prefersReducedMotion.current ? 0 : 700 })
  })
  $effect(() => {
    if (!canvas || !width || !data.length) return
    const context = prepare(canvas, width, height)
    const colors = used.map((provider) => resolve(canvas!, paint(provider)))
    const empty = resolve(canvas, 'var(--foreground)')
    const room = width / data.length
    const cell = Math.min(step, room)
    const dot = cell - Math.min(2, cell * 0.3)
    // Every column has the same number of dots. Wide ones leave a dot free between them.
    const fits = Math.max(1, Math.floor(room / cell + 0.001))
    const across = fits > 2 ? fits - 1 : fits
    for (let i = 0; i < data.length; i++) {
      const start = cell < step ? i * room : Math.round(i * room)
      // Columns rise one after the other, from the oldest to the newest.
      const rise = Math.max(0, Math.min(1, grown.current * 1.7 - (i / data.length) * 0.7))
      const tops: number[] = []
      for (const provider of used)
        tops.push((tops.at(-1) ?? 0) + ((data[i].parts[provider] ?? 0) / axis.max) * rows * rise)
      const quiet = active >= 0 && active !== i
      for (let y = 0; y < rows; y++) {
        const index = tops.findIndex((top) => top > y + (top === tops.at(-1) ? 0 : 0.5))
        for (let x = 0; x < across; x++) {
          if (index < 0) {
            context.globalAlpha = active === i ? 0.13 : 0.045
            context.fillStyle = empty
          } else {
            const edge = Math.min(1, Math.max(0.3, tops.at(-1)! - y))
            const back = focus !== null && used[index] !== focus
            context.globalAlpha =
              edge * (0.6 + grain(i * across + x, y) * 0.4) * (quiet ? 0.45 : 1) * (back ? 0.15 : 1)
            context.fillStyle = colors[index]
          }
          context.fillRect(start + x * cell, height - (y + 1) * step + 1, dot, step - 2)
        }
      }
    }
  })

  const shown = $derived(data[active])
  const spot = (index: number) => ((index + 0.5) / data.length) * 100
  const labels = $derived(
    [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])].filter((i) => data[i])
  )
  function point(event: PointerEvent & { currentTarget: HTMLElement }) {
    const box = event.currentTarget.getBoundingClientRect()
    const at = Math.floor(((event.clientX - box.left) / box.width) * data.length)
    active = Math.max(0, Math.min(data.length - 1, at))
  }
  function key(event: KeyboardEvent) {
    const from = active < 0 ? data.length - 1 : active
    const next = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: data.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    active = Math.max(0, Math.min(data.length - 1, next))
  }
</script>

<div class="text-2xs text-faint tabular">
  <!-- One tab stop: arrow keys move between columns and the slider role reads each value. -->
  <div
    class="relative rounded-sm"
    style:height="{height}px"
    role="slider"
    tabindex="0"
    aria-label={metric === 'cost' ? 'Cost over time' : 'Tokens over time'}
    aria-valuemin={0}
    aria-valuemax={Math.max(0, data.length - 1)}
    aria-valuenow={Math.max(0, active)}
    aria-valuetext={shown
      ? shown.label + ', ' + amount(shown.total, metric)
      : 'Use the arrow keys to read each column'}
    bind:clientWidth={width}
    onkeydown={key}
    onfocus={(event) =>
      event.currentTarget.matches(':focus-visible') && active < 0 && (active = data.length - 1)}
    onblur={() => (active = -1)}
    onpointermove={point}
    onpointerleave={() => (active = -1)}
  >
    <canvas bind:this={canvas} class="block size-full" aria-hidden="true"></canvas>
    <span class="absolute top-0 left-0 rounded-br-sm bg-card pr-2 pb-1 leading-none"
      >{tickLabel(axis.max, metric)}</span
    >
    {#if shown}
      <div
        transition:fade
        class="surface-float pointer-events-none absolute top-2 z-10 min-w-40 rounded-md px-3 py-2 text-xs"
        style:left="{spot(active)}%"
        style:transform={spot(active) > 55 ? 'translateX(calc(-100% - 20px))' : 'translateX(20px)'}
      >
        <p class="text-muted-foreground">{shown.label}</p>
        <p class="mt-0.5 text-base font-semibold text-foreground">{amount(shown.total, metric)}</p>
        {#if used.length > 1}
          <div class="mt-1.5 space-y-1">
            {#each used.filter((provider) => shown.parts[provider]) as provider (provider)}
              <p class="flex items-center gap-1.5 text-secondary-foreground">
                <span class="size-1.5" style:background={paint(provider)}></span>{providerNames[
                  provider
                ]}<span class="ml-auto pl-5">{amount(shown.parts[provider], metric)}</span>
              </p>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </div>
  <div class="relative mt-2.5 h-4">
    {#each labels as i (data[i].key)}
      <span
        class={[
          'absolute whitespace-nowrap',
          i > 0 && (i === data.length - 1 ? '-translate-x-full' : '-translate-x-1/2')
        ]}
        style:left="{i === 0 ? 0 : i === data.length - 1 ? 100 : spot(i)}%">{data[i].tick}</span
      >
    {/each}
  </div>
</div>
