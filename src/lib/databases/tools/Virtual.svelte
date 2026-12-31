<script lang="ts" generics="T">
  import type { Snippet } from 'svelte'
  let {
    rows,
    size = 34,
    height = 320,
    children
  }: { rows: T[]; size?: number; height?: number; children: Snippet<[T, number]> } = $props()
  let top = $state(0),
    viewport = $state(0)
  const start = $derived(
    Math.max(0, Math.min(Math.floor(top / size), rows.length - Math.ceil(viewport / size)) - 5)
  )
</script>

<div
  class="min-h-0 overflow-auto"
  style:max-height="{height}px"
  bind:clientHeight={viewport}
  onscroll={(e) => (top = e.currentTarget.scrollTop)}
>
  <div style:height="{rows.length * size}px" style:padding-top="{start * size}px">
    {#each rows.slice(start, start + Math.ceil(viewport / size) + 12) as row, i (start + i)}
      <div style:height="{size}px">{@render children(row, start + i)}</div>
    {/each}
  </div>
</div>
