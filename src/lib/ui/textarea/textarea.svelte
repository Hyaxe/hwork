<script lang="ts">
  import { cn, type WithElementRef, type WithoutChildren } from '$lib/ui/utils'
  import type { HTMLTextareaAttributes } from 'svelte/elements'

  let {
    ref = $bindable(),
    value = $bindable(),
    class: className,
    'data-slot': dataSlot = 'textarea',
    ...restProps
  }: WithoutChildren<WithElementRef<HTMLTextareaAttributes, HTMLTextAreaElement>> = $props()
</script>

<textarea
  bind:this={ref}
  data-slot={dataSlot}
  class={cn(
    'w-full min-w-0 rounded-md bg-muted px-2.5 py-2 text-sm text-foreground shadow-[inset_0_0_0_1px_var(--input)] outline-none transition-[box-shadow,background-color] placeholder:text-faint hover:bg-accent focus-visible:bg-well focus-visible:shadow-[inset_0_0_0_1px_var(--ring),0_0_0_3px_color-mix(in_oklab,var(--ring)_22%,transparent)] disabled:opacity-50',
    className
  )}
  bind:value
  {...restProps}
></textarea>
