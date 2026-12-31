<script lang="ts">
  import { app } from '$lib/app/app.svelte'
  import { chooseFile } from './engine'
  import { dismissed } from './state.svelte'
  import { Dialog, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import type { RowsSource } from 'common/interfaces/dataFiles'
  import type { DataSummary } from 'common/interfaces/dataSummary'
  import Sigma from '@lucide/svelte/icons/sigma'
  import Copy from '@lucide/svelte/icons/copy'
  import Download from '@lucide/svelte/icons/download'
  import Message from '@lucide/svelte/icons/message-square-plus'
  import { Button, DropdownMenu, Tip } from '$lib/ui'
  import { databases, type QueryTab } from './state.svelte'
  import { copyRows } from './query/copy'
  import { formats } from './sql'
  import type { Engine, GridColumn, Row } from './types'

  let {
    connection,
    source,
    schema,
    tabUid,
    owner,
    hidden = [],
    columns,
    rows,
    selected,
    engine,
    table,
    onchat
  }: {
    source: RowsSource
    schema: string
    tabUid: string
    owner?: QueryTab
    hidden?: string[]
    connection: string
    columns: GridColumn[]
    rows: Row[]
    selected: Set<Row>
    engine: Engine
    table?: string
    onchat: (rows: Row[]) => void
  } = $props()
  const names = $derived(columns.map((c) => c.name))
  const pick = () => (selected.size ? rows.filter((r) => selected.has(r)) : rows)
  const scope = $derived(
    selected.size
      ? selected.size === 1
        ? 'the selected row'
        : selected.size.toLocaleString('en') + ' selected rows'
      : 'all loaded rows'
  )
  const session = $derived(databases.session(connection)!)
  const target = $derived(source.type === 'table' ? source.table : 'result')
  const args = () => ({
    source:
      source.type === 'table'
        ? { ...source, columns: names.filter((n) => !hidden.includes(n)) }
        : source,
    schema,
    tabUid: source.type === 'table' ? crypto.randomUUID() : tabUid,
    autocommit: !owner?.manual
  })
  const exportsList = [
    ['csv', 'CSV'],
    ['tsv', 'TSV'],
    ['json', 'JSON'],
    ['sql', 'SQL insert'],
    ['md', 'Markdown'],
    ['php', 'PHP'],
    ['parquet', 'Parquet']
  ]
  async function withTab(action: () => Promise<void>) {
    const tab = owner
    if (tab?.running || tab?.settling) return
    if (tab) tab.settling = true
    try {
      await action()
    } finally {
      if (tab) {
        const current = databases.session(tab.connection)
        if (tab.manual && current?.state === 'open')
          tab.transaction = await current
            .ask<boolean>('is-tab-in-transaction', { tabUid: tab.key })
            .catch(() => true)
        tab.settling = false
      }
    }
  }
  async function download(ext: string) {
    const options = args(),
      current = session,
      name = target
    try {
      const file = await chooseFile({
        title: 'Export rows',
        save: true,
        extensions: [ext],
        name: name + '.' + ext
      })
      if (!file) return
      const csvOptions = {
        header: true,
        fieldDelimiter: ext === 'tsv' ? '\t' : ',',
        linesTerminator: '\\n',
        stringDelimiter: 'double'
      }
      await current.ask(ext === 'parquet' ? 'export-parquet' : 'export-rows', {
        ...options,
        file,
        overwrite: true,
        format: ext === 'tsv' ? 'csv' : ext,
        table: name,
        csvOptions
      })
    } catch (e) {
      if (!dismissed(e)) app.error(e)
    }
  }
  let open = $state(false),
    summary = $state.raw<DataSummary>(),
    error = $state('')
  async function summarize() {
    open = true
    summary = undefined
    error = ''
    try {
      summary = await session.ask<DataSummary>('get-data-summary', args())
    } catch (e) {
      if (dismissed(e)) open = false
      else error = String(e)
    }
  }
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props: menu })}
      <Tip text="Copy {scope}">
        {#snippet children({ props })}<Button
            {...props}
            {...menu}
            variant="ghost"
            size="icon-sm"
            aria-label="Copy rows"
            disabled={!rows.length}><Copy /></Button
          >{/snippet}
      </Tip>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-52">
    <DropdownMenu.Label>Copy {scope}</DropdownMenu.Label>
    {#each formats as format (format.id)}
      <DropdownMenu.Item
        onSelect={() =>
          databases.copy(copyRows(format.id, columns, pick(), engine, table), 'Copied ' + format.label)}
        >{format.label}</DropdownMenu.Item
      >
    {/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props: menu })}
      <Tip
        text={source.type === 'table'
          ? 'Export all matching rows'
          : 'Run this statement again to export all rows'}
      >
        {#snippet children({ props })}<Button
            {...props}
            {...menu}
            variant="ghost"
            size="icon-sm"
            aria-label="Export rows"
            disabled={!rows.length}><Download /></Button
          >{/snippet}
      </Tip>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-52">
    <DropdownMenu.Label
      >{source.type === 'table' ? 'All matching rows' : 'Run again and export all'}</DropdownMenu.Label
    >
    {#each exportsList as entry (entry[0])}<DropdownMenu.Item
        onSelect={() => withTab(() => download(entry[0]))}>{entry[1]} file</DropdownMenu.Item
      >{/each}
  </DropdownMenu.Content>
</DropdownMenu.Root>
{#if session.can.dataSummary}
  <Button
    size="icon-sm"
    variant="ghost"
    aria-label="Data summary"
    title="Data summary"
    onclick={() => withTab(summarize)}><Sigma /></Button
  >
{/if}
{#if open}
  <Dialog title="Data summary" close={() => (open = false)} class="w-[min(980px,calc(100vw-32px))]">
    {#if error}<p in:fade role="alert" class="text-destructive">{error}</p>
    {:else if summary}
      <div in:fade class="overflow-auto text-xs tabular">
        <p class="mb-2">{summary.rows.toLocaleString('en')} rows</p>
        <table class="text-left whitespace-nowrap">
          <thead
            ><tr
              >{#each ['Column', 'Type', 'Null %', 'Distinct', 'Minimum', 'Maximum', 'Average', 'Deviation', 'Q1', 'Median', 'Q3'] as label (label)}<th
                  class="px-2 py-1 font-medium text-muted-foreground">{label}</th
                >{/each}</tr
            ></thead
          >
          <tbody
            >{#each summary.columns as c, i (i)}<tr class="border-t"
                >{#each [c.name, c.type, c.nullPercentage, c.distinct, c.min, c.max, c.average, c.deviation, c.q25, c.median, c.q75] as v, j (j)}<td
                    class="px-2 py-1 select-text">{v ?? ''}</td
                  >{/each}</tr
              >{/each}</tbody
          >
        </table>
      </div>
    {:else}<Spinner />{/if}
  </Dialog>
{/if}
<Tip text="Send {selected.size ? scope : 'the query and first rows'} to chat" keys="Alt C">
  {#snippet children({ props })}<Button
      {...props}
      variant="ghost"
      size="sm"
      onclick={() => onchat(pick())}
      ><Message /><span class="max-[1100px]:sr-only">Send to chat</span></Button
    >{/snippet}
</Tip>
