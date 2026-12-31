<script lang="ts">
  import { Tabs as Primitive } from 'bits-ui'
  import { cn } from '$lib/ui/utils'
  let { ref = $bindable(null), class: className, ...rest }: Primitive.TriggerProps = $props()
</script>

<Primitive.Trigger
  bind:ref
  class={cn(
    "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=active]:text-foreground [&_svg:not([class*='size-'])]:size-3.5",
    className
  )}
  {...rest}
/>
