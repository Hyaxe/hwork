<script lang="ts">
  import FilesIcon from '@lucide/svelte/icons/files'
  import Copy from '@lucide/svelte/icons/copy'
  import Message from '@lucide/svelte/icons/message-square-plus'
  import { ContextMenu, Kbd } from '$lib/ui'
  import type { Place } from './grid'
  import { databases } from './state.svelte'
  import { copyRows } from './query/copy'
  import { formats, show } from './sql'
  import type { Engine, GridColumn, Row } from './types'

  /** Copy and chat entries shared by query results and tables. */
  let {
    place,
    columns,
    engine,
    table,
    values = (row) => row,
    onchat
  }: {
    place: Place
    columns: GridColumn[]
    engine: Engine
    table?: string
    values?: (row: Row) => Row
    onchat: (rows: Row[]) => void
  } = $props()
  const amount = $derived(place.rows.length === 1 ? 'row' : place.rows.length + ' rows')
</script>

<ContextMenu.Item
  onSelect={() =>
    databases.copy(
      place.value === null || place.value === undefined ? '' : show(place.value),
      'Copied value'
    )}><Copy />Copy value<span class="ml-auto"><Kbd keys="Ctrl C" /></span></ContextMenu.Item
>
<ContextMenu.Separator />
{#each formats as format (format.id)}
  <ContextMenu.Item
    onSelect={() =>
      databases.copy(
        copyRows(format.id, columns, place.rows.map(values), engine, table),
        'Copied ' + amount
      )}
    ><FilesIcon />Copy {amount} as {format.label
      .replace(' table', '')
      .replace(' statements', '')}</ContextMenu.Item
  >
{/each}
<ContextMenu.Separator />
<ContextMenu.Item onSelect={() => onchat(place.rows)}><Message />Send {amount} to chat</ContextMenu.Item
>
