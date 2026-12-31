<script lang="ts">
  import { DropdownMenu as Primitive } from 'bits-ui'
  import Check from '@lucide/svelte/icons/check'
  import { cn } from '$lib/ui/utils'
  import type { Snippet } from 'svelte'
  let {
    ref = $bindable(null),
    class: className,
    children: label,
    ...rest
  }: Omit<Primitive.RadioItemProps, 'children' | 'child'> & { children?: Snippet } = $props()
</script>

<Primitive.RadioItem
  bind:ref
  class={cn(
    'relative flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-sm text-secondary-foreground outline-none select-none data-highlighted:bg-accent data-highlighted:text-foreground data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg:not([class*=size-])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground',
    className
  )}
  {...rest}
>
  {#snippet children({ checked })}
    {@render label?.()}
    {#if checked}<Check class="ml-auto text-foreground!" />{/if}
  {/snippet}
</Primitive.RadioItem>
