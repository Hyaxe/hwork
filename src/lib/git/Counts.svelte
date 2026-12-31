<script lang="ts">
  import { cn } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  let {
    added,
    removed,
    class: className
  }: { added: number | null; removed: number | null; class?: string } = $props()
</script>

<span class={cn('flex shrink-0 gap-1.5 text-xs tabular', className)}>
  {#if added === null}<span in:fade class="text-faint">binary</span>
  {:else}
    {#if added}<span transition:fade class="text-positive">+{added}</span>{/if}
    {#if removed}<span transition:fade class="text-destructive">−{removed}</span>{/if}
  {/if}
</span>
