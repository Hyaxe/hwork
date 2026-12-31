<script lang="ts">
  import { fade, slide } from '$lib/ui/motion'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import { duration } from '$lib/app/format'
  import type { Item } from '$lib/app/types'
  import { summarize } from './work'
  import WorkRow from './WorkRow.svelte'

  let { items, live, stopped = false }: { items: Item[]; live: boolean; stopped?: boolean } = $props()
  /** Live work stays visible. Once the turn moves on, a longer log folds to one line. */
  let chosen = $state<boolean | null>(null)
  const folds = $derived(items.length > 2)
  const open = $derived(!folds || (chosen ?? live))
  const took = $derived(
    items.reduce((sum, i) => sum + (i.started && i.finished ? i.finished - i.started : 0), 0)
  )
  const failed = $derived(items.filter((i) => i.status === 'failed').length)
</script>

<div class="-mx-1.5 my-2">
  {#if folds}
    <button
      transition:fade
      class="flex h-7 items-center gap-2 rounded-md px-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      aria-expanded={open}
      onclick={() => (chosen = !open)}
    >
      <Chevron class={['size-4 text-faint transition-transform', open && 'rotate-90']} />{summarize(
        items
      )}
      {#if failed}<span transition:fade class="text-xs text-destructive">{failed} failed</span>{/if}
      {#if took > 900}<span transition:fade class="text-xs text-faint tabular">{duration(took)}</span
        >{/if}
    </button>
  {/if}
  {#if open}
    <div transition:slide class={folds ? 'ml-2' : ''}>
      {#each items as item (item.id)}<WorkRow {item} {stopped} />{/each}
    </div>
  {/if}
</div>
