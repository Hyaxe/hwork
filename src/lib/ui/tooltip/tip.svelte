<script lang="ts">
  import { Tooltip } from 'bits-ui'
  import type { Snippet } from 'svelte'
  import Kbd from '../Kbd.svelte'
  let {
    text,
    keys,
    side = 'bottom',
    content,
    children
  }: {
    text?: string
    keys?: string
    side?: 'top' | 'right' | 'bottom' | 'left'
    /** Replaces `text` when one line is not enough. */
    content?: Snippet
    children: Snippet<[{ props: Record<string, unknown> }]>
  } = $props()
</script>

<!-- Usage: <Tip text="New thread" keys="Ctrl N">{#snippet children({ props })}<Button {...props} />{/snippet}</Tip> -->
<Tooltip.Root delayDuration={350}>
  <Tooltip.Trigger>
    {#snippet child({ props })}{@render children({ props })}{/snippet}
  </Tooltip.Trigger>
  <Tooltip.Portal>
    <Tooltip.Content
      {side}
      sideOffset={6}
      collisionPadding={8}
      escapeKeydownBehavior="ignore"
      class="surface-float z-60 {keys
        ? 'pr-1'
        : 'pr-2'} flex items-center gap-2 rounded-md py-1 pl-2 text-xs text-foreground fill-mode-forwards duration-(--quick) ease-(--ease) data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
    >
      {#if content}<div class="px-1 py-0.5">{@render content()}</div>{:else}{text}{/if}{#if keys}<Kbd
          {keys}
        />{/if}
    </Tooltip.Content>
  </Tooltip.Portal>
</Tooltip.Root>
