<script lang="ts">
  import Key from '@lucide/svelte/icons/key-round'
  import Link from '@lucide/svelte/icons/link-2'
  import type { GridColumn } from './types'

  let { column }: { column: Pick<GridColumn, 'primary' | 'foreign' | 'indexed'> } = $props()
</script>

{#if column.primary}<Key class="size-3 text-key-primary" aria-label="Primary key" />
{:else if column.foreign}<Link class="size-3 text-value-data" aria-label="Foreign key" />
{:else if column.indexed === 'unique'}<Key class="size-3 text-key-unique" aria-label="Unique" />
{:else if column.indexed}<Key class="size-3 text-faint" aria-label="Indexed" />{/if}
