<script lang="ts">
  import { DropdownMenu as Primitive } from 'bits-ui'
  import { cn } from '$lib/ui/utils'
  let { ref = $bindable(null), class: className, ...rest }: Primitive.ContentProps = $props()
</script>

<Primitive.Portal>
  <Primitive.Content
    bind:ref
    sideOffset={6}
    collisionPadding={8}
    class={cn(
      'surface-float z-50 min-w-44 rounded-lg p-1 text-sm outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97 duration-(--base) ease-(--ease) data-[state=closed]:duration-(--quick) fill-mode-forwards origin-(--bits-floating-transform-origin) max-h-(--bits-floating-available-height) overflow-y-auto',
      className
    )}
    {...rest}
  />
</Primitive.Portal>
