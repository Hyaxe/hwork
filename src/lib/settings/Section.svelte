<script lang="ts">
  import { fade, slide } from '$lib/ui/motion'
  import type { Snippet } from 'svelte'
  let {
    title,
    text,
    actions,
    children
  }: { title: string; text?: string; actions?: Snippet; children: Snippet } = $props()
</script>

<section class="mb-9">
  <div class="flex min-h-8 items-end gap-3 border-b pb-2">
    <div class="min-w-0 grow">
      <h2 class="text-sm font-semibold">{title}</h2>
      {#if text}<p transition:slide class="mt-0.5 text-xs text-pretty text-muted-foreground">
          {text}
        </p>{/if}
    </div>
    {#if actions}<div transition:fade class="-mr-2.5 flex shrink-0 items-center gap-1">
        {@render actions()}
      </div>{/if}
  </div>
  <div class="divide-y">{@render children()}</div>
</section>
