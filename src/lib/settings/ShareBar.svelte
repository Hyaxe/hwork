<script lang="ts">
  import PixelBar from './PixelBar.svelte'
  import { amount, percent, type Metric, type Segment } from './usage'

  let {
    title,
    note,
    segments,
    metric
  }: { title: string; note?: string; segments: Segment[]; metric: Metric } = $props()
  const shown = $derived(segments.filter((segment) => segment.value > 1e-9))
  const total = $derived(shown.reduce((sum, segment) => sum + segment.value, 0))
</script>

{#if total}
  <div>
    <div class="mb-3 flex items-baseline gap-3">
      <h3 class="text-sm font-medium">{title}</h3>
      {#if note}<span class="ml-auto text-xs text-muted-foreground tabular">{note}</span>{/if}
    </div>
    <PixelBar rows={4} parts={shown.map(({ value, color }) => ({ value: value / total, color }))} />
    <ul class="mt-3 flex flex-wrap gap-x-8 gap-y-3 tabular">
      {#each shown as { label, value, color } (label)}
        <li>
          <p class="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span class="size-1.5" style:background={color}></span>{label}
          </p>
          <p class="mt-0.5 text-sm">
            {amount(value, metric)} <span class="text-xs text-faint">{percent(value / total)}</span>
          </p>
        </li>
      {/each}
    </ul>
  </div>
{/if}
