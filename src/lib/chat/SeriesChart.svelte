<script lang="ts">
  import type { Series } from './series'
  let { data }: { data: Series } = $props()
  let focus = $state<number | null>(null)
  const low = $derived(Math.min(0, ...data.values))
  const high = $derived(Math.max(0, ...data.values))
  const count = $derived(data.values.length)
  const x = (i: number) => (100 * (i + 0.5)) / count
  const y = (v: number) => 100 - 100 * ((v - low) / (high - low || 1))
  const points = $derived(data.values.map((v, i) => x(i) + ',' + y(v)).join(' '))
  const caption = (i: number) => data.labels[i] + ': ' + data.values[i].toLocaleString('en')
</script>

<figure class="my-4 rounded-lg border bg-well px-4 pt-3 pb-2 text-xs">
  <figcaption class="flex flex-wrap items-baseline justify-between gap-2">
    <strong class="text-sm font-medium">{data.title}</strong>
    <span class="text-muted-foreground tabular"
      >{focus === null ? (data.subtitle ?? '') : caption(focus)}</span
    >
  </figcaption>
  <div class="mt-3 flex gap-2">
    <div
      class="flex w-8 shrink-0 flex-col justify-between text-right text-2xs text-faint tabular"
      aria-hidden="true"
    >
      <span class="-mt-1.5">{high.toLocaleString('en', { notation: 'compact' })}</span>
      <span class="-mb-1.5">{low.toLocaleString('en', { notation: 'compact' })}</span>
    </div>
    <div class="relative flex h-32 grow text-working">
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        class="pointer-events-none absolute inset-0 size-full"
        aria-hidden="true"
      >
        {#each [0, 50, 100] as line}
          <line
            x1="0"
            x2="100"
            y1={line}
            y2={line}
            stroke="var(--border)"
            vector-effect="non-scaling-stroke"
          />
        {/each}
        {#if data.type === 'bar'}
          {#each data.values as v, i}
            <rect
              x={x(i) - 36 / count}
              width={72 / count}
              y={Math.min(y(0), y(v))}
              height={Math.abs(y(0) - y(v))}
              fill="currentColor"
              opacity={focus === null || i === focus ? 0.9 : 0.4}
            />
          {/each}
        {:else}
          {#if data.type === 'area'}
            <polygon
              points="{x(0)},{y(0)} {points} {x(count - 1)},{y(0)}"
              fill="currentColor"
              opacity=".14"
            />
          {/if}
          <polyline
            {points}
            stroke="currentColor"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
            fill="none"
          />
        {/if}
      </svg>
      {#each data.labels as _, i}
        <button
          class="relative min-w-0 flex-1 cursor-crosshair outline-none hover:bg-muted focus-visible:bg-accent"
          aria-label={caption(i)}
          onfocus={() => (focus = i)}
          onblur={() => (focus = null)}
          onpointerenter={() => (focus = i)}
          onpointerleave={() => (focus = null)}
        ></button>
      {/each}
    </div>
  </div>
  <div class="mt-1.5 ml-10 flex justify-between text-2xs text-faint tabular">
    <span>{data.labels[0]}</span><span>{data.labels[count - 1]}</span>
  </div>
</figure>
