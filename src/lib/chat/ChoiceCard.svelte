<script lang="ts">
  import Learn from '@lucide/svelte/icons/graduation-cap'
  import type { ItemOf } from '$lib/app/types'
  let { item }: { item: ItemOf<'choice'> } = $props()
  const same = $derived(!!item.marked && item.marked === item.answer)
</script>

<!-- What the person decided in Learn mode, and only now what the model had marked. -->
<section
  aria-label="Your decision"
  class="my-3 flex gap-2.5 rounded-lg border px-3 py-2.5 text-sm [overflow-wrap:anywhere]"
>
  <Learn class="mt-0.5 size-4 shrink-0 text-faint" />
  <div class="min-w-0">
    <p class="text-muted-foreground">{item.question}</p>
    <p class="mt-1">
      You chose <span class="font-medium">{item.answer}</span>{item.why ? ': ' + item.why : ''}
    </p>
    {#if item.marked}<p class="mt-1 text-xs text-muted-foreground">
        {same ? 'The model had marked the same one.' : 'The model had marked ' + item.marked + '.'}
      </p>{/if}
  </div>
</section>
