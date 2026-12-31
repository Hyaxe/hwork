<script lang="ts">
  import { DropdownMenu as Primitive } from 'bits-ui'
  import { cn } from '$lib/ui/utils'
  let {
    ref = $bindable(null),
    class: className,
    tone = 'default',
    ...rest
  }: Primitive.ItemProps & { tone?: 'default' | 'danger' } = $props()
</script>

<Primitive.Item
  bind:ref
  class={cn(
    'relative flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-sm text-secondary-foreground outline-none select-none data-highlighted:bg-accent data-highlighted:text-foreground data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg:not([class*=size-])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground [&>kbd]:ml-auto [&>kbd]:pl-4',
    tone === 'danger' &&
      'text-destructive data-highlighted:bg-destructive/14 data-highlighted:text-destructive [&_svg]:text-destructive',
    className
  )}
  {...rest}
/>
