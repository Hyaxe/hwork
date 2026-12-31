<script lang="ts">
  import { cn } from '$lib/ui'
  import type { Environment } from './types'
  let { environment, class: className }: { environment: Environment; class?: string } = $props()
</script>

{#if environment !== 'none'}
  <span
    class={cn(
      'shrink-0 text-2xs font-medium',
      environment === 'production' ? 'text-waiting' : 'font-normal text-faint',
      className
    )}>{environment}</span
  >
{/if}
