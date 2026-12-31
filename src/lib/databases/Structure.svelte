<script lang="ts">
  import { fade, flip, slide } from '$lib/ui/motion'
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right'
  import KeyIcon from './KeyIcon.svelte'
  import { databases, type TableTab } from './state.svelte'
  import type { Table } from './types'

  let { tab, table }: { tab: TableTab; table: Table } = $props()
  const links = $derived(new Map(table.foreignKeys.map((f) => [f.column, f])))
  const incoming = $derived(
    (databases.schemas[tab.connection]?.tables ?? []).flatMap((t) =>
      t.foreignKeys
        .filter((f) => (!f.schema || f.schema === table.schema) && f.table.toLowerCase() === table.name.toLowerCase())
        .map((f) => ({ table: t, key: f }))
    )
  )
  const nullable = $derived(table.columns.some((c) => c.nullable !== undefined))
  const defaults = $derived(table.columns.some((c) => c.default != null))
  const open = (name: string, schema?: string) => databases.openTable(tab.connection, name, schema)
</script>

{#snippet link(name: string, column: string, schema?: string)}
  <button
    class="inline-flex max-w-full items-center gap-1 rounded-sm font-mono font-[350] text-foreground underline decoration-input underline-offset-4 hover:decoration-foreground"
    title="Open {name}"
    onclick={() => open(name, schema)}><span class="truncate">{name}.{column}</span><ArrowUpRight class="size-3 text-faint" /></button
  >
{/snippet}

<div class="h-full overflow-auto">
  <div class="flex max-w-4xl flex-col gap-8 px-5 py-4 text-sm">
    <section aria-label="Columns">
      <table class="w-full text-left">
        <thead class="text-xs text-muted-foreground">
          <tr class="border-b [&>th]:h-8 [&>th]:pr-4 [&>th]:font-medium">
            <th>Column</th><th>Type</th>{#if nullable}<th>Empty values</th>{/if}{#if defaults}<th>Default</th>{/if}{#if links.size}<th>Refers to</th
              >{/if}
          </tr>
        </thead>
        <tbody>
          {#each table.columns as column (column.name)}
            {const target = $derived(links.get(column.name))}
            <tr class="border-b border-border/50 [&>td]:h-8 [&>td]:pr-4">
              <td
                ><span class="flex items-center gap-2 font-mono font-[350] text-xs"
                  >{column.name}<KeyIcon column={{ ...column, foreign: target }} /></span
                ></td
              >
              <td class="font-mono font-[350] text-xs text-muted-foreground">{column.type.toLowerCase() || 'any'}</td>
              {#if nullable}<td class="text-xs text-muted-foreground">{column.nullable ? 'allowed' : 'required'}</td>{/if}
              {#if defaults}<td class="font-mono font-[350] text-xs text-muted-foreground">{column.default ?? ''}</td>{/if}
              {#if links.size}<td class="text-xs"
                  >{#if target}{@render link(target.table, target.to, target.schema)}{/if}</td
                >{/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
    {#if incoming.length}
      <section transition:fade>
        <h3 class="mb-1.5 text-xs font-medium text-muted-foreground">Referenced by</h3>
        {#each incoming as item (item.table.schema + item.table.name + item.key.column)}
          <p animate:flip transition:slide class="flex h-7 items-center gap-2 text-xs">
            {@render link(item.table.name, item.key.column, item.table.schema)}<ArrowRight class="size-3 text-faint" /><span
              class="font-mono font-[350] text-muted-foreground">{item.key.to}</span
            >
          </p>
        {/each}
      </section>
    {/if}
    {#if table.kind === 'table'}
      <section transition:fade>
        <h3 class="mb-1.5 text-xs font-medium text-muted-foreground">Indexes</h3>
        {#each table.indexes as index (index.name)}<p animate:flip transition:slide class="flex h-7 items-center font-mono font-[350] text-xs">
            {index.name} ({index.columns.join(', ')}){index.unique ? ' · unique' : ''}
          </p>
        {:else}<p class="text-xs text-faint">{table.columns.some((c) => c.primary) ? 'Only the primary key is indexed.' : 'No indexes.'}</p>{/each}
      </section>
    {/if}
  </div>
</div>
