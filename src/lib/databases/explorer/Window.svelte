<script lang="ts" generics="T">
  import { tick, type Snippet } from 'svelte'
  import { fade } from '$lib/ui/motion'
  let { items, children, depth = 1 }: { items: T[]; children: Snippet<[T]>; depth?: number } = $props()
  const limit = 80
  let start = $state(0)
  const offset = $derived(Math.min(start, Math.max(0, Math.floor((items.length - 1) / limit) * limit)))
  let container: HTMLDivElement
  async function move(by: number) {
    start = offset + by
    await tick()
    container.querySelector<HTMLElement>('[data-row]')?.focus()
  }
</script>

{#snippet pager(by: number, label: string)}
  <button
    data-row={depth}
    class="h-8 w-full rounded-md text-xs text-muted-foreground hover:bg-muted focus-visible:bg-selected"
    onclick={() => move(by)}>{label}</button
  >
{/snippet}
{#if offset}{@render pager(-limit, 'Previous ' + limit)}{/if}
<div bind:this={container}>
  {#key offset}
    <div in:fade>
      {#each items.slice(offset, offset + limit) as item (item)}{@render children(item)}{/each}
    </div>
  {/key}
</div>
{#if items.length > offset + limit}{@render pager(
    limit,
    'Next ' + Math.min(limit, items.length - offset - limit) + ' of ' + items.length
  )}{/if}
