<script lang="ts">
  import Flame from '@lucide/svelte/icons/flame'
  import Bird from '@lucide/svelte/icons/bird'
  import Feather from '@lucide/svelte/icons/feather'
  import Fish from '@lucide/svelte/icons/fish'
  import Database from '@lucide/svelte/icons/database'
  import type { Engine } from './types'
  let { engine, class: className = 'size-4' }: { engine: Engine; class?: string } = $props()
</script>

{#if engine === 'sqlite'}<Feather class={className} />
{:else if engine === 'duckdb'}<Bird class={className} />
{:else if engine === 'firebird'}<Flame class={className} />
{:else if engine === 'mysql' || engine === 'mariadb'}<Fish class={className} />
{:else if engine === 'postgres'}
  <svg
    viewBox="0 0 24 24"
    class={['lucide', className]}
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M9.5 4.6C10.3 3.6 11.8 3 13.4 3 17.6 3 21 6 21 10c0 2.6-1 4.3-2.6 5.5" />
    <path d="M9.5 4.6C6 3.2 3 5 3 9c0 3.400 1.600 6.600 3.800 6.600 1.300 0 2.200-1 2.700-2.600" />
    <path
      d="M9.500 4.600C11.400 6.500 11.200 10.600 9.500 13v4.800c0 1.700.900 3.200 2.700 3.200s2.800-1.300 2.800-3v-2.500h3.400c1.200 0 1.800.500 2.600.500"
    />
    <path d="M15.500 9h.010" />
  </svg>
{:else}<Database class={className} />{/if}
