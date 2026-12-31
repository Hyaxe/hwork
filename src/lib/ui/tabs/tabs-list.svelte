<script lang="ts">
  import { Tabs as Primitive } from 'bits-ui'
  import { cn } from '$lib/ui/utils'
  import { glide } from '../motion'
  let { ref = $bindable(null), class: className, ...rest }: Primitive.ListProps = $props()
</script>

<Primitive.List
  bind:ref
  class={cn('flex items-center gap-0.5', className)}
  {@attach glide('[data-state=active]')}
  {...rest}
/>
