<script lang="ts">
  import { slide } from '$lib/ui/motion'
  import type { Snippet } from 'svelte'
  /** `id` is what settings search scrolls to. */
  let { id, label, hint, children }: { id?: string; label: string; hint?: string; children: Snippet } =
    $props()
</script>

<div {id} class="flex min-h-12 items-center gap-6 py-2.5">
  <div class="min-w-0 grow">
    <p class="text-sm">{label}</p>
    {#if hint}<p transition:slide class="mt-0.5 max-w-[62ch] text-xs text-pretty text-muted-foreground">
        {hint}
      </p>{/if}
  </div>
  <div class="flex shrink-0 items-center gap-2">{@render children()}</div>
</div>
