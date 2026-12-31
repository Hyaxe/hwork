<script lang="ts">
  import type { Component, Snippet } from 'svelte'
  import { rise } from './motion'
  let {
    icon: Icon,
    title,
    text,
    children
  }: { icon?: Component<any>; title: string; text?: string; children?: Snippet } = $props()
</script>

<div in:rise class="m-auto flex max-w-sm flex-col items-center gap-1 p-8 text-center">
  {#if Icon}<span
      class="mb-3 grid size-10 place-items-center rounded-lg bg-muted text-muted-foreground shadow-lit"
      ><Icon class="size-5" /></span
    >{/if}
  <p class="text-base font-semibold text-foreground">{title}</p>
  {#if text}<p class="text-sm text-balance text-muted-foreground">{text}</p>{/if}
  {#if children}<div class="mt-4 flex flex-wrap justify-center gap-2">{@render children()}</div>{/if}
</div>
