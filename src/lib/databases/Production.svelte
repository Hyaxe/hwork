<script lang="ts">
  import { fade } from '$lib/ui/motion'
  import type { Environment } from './types'
  let { environment, all = false }: { environment: Environment; all?: boolean } = $props()
</script>

{#if environment === 'production'}<span in:fade class="shrink-0 text-2xs font-medium text-waiting"
    >production</span
  >{:else if all && environment !== 'none'}<span in:fade class="shrink-0 text-2xs text-faint"
    >{environment}</span
  >{/if}
