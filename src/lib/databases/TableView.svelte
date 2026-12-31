<script lang="ts">
  import { untrack } from 'svelte'
  import Filter from '@lucide/svelte/icons/list-filter'
  import Refresh from '@lucide/svelte/icons/rotate-cw'
  import Plus from '@lucide/svelte/icons/plus'
  import Code from '@lucide/svelte/icons/square-terminal'
  import Copy from '@lucide/svelte/icons/copy'
  import CopyPlus from '@lucide/svelte/icons/copy-plus'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Undo from '@lucide/svelte/icons/undo-2'
  import Pencil from '@lucide/svelte/icons/pencil'
  import ArrowRight from '@lucide/svelte/icons/arrow-up-right'
  import Lock from '@lucide/svelte/icons/lock-keyhole'
  import Alert from '@lucide/svelte/icons/circle-alert'
  import { Button, ContextMenu, Empty, Kbd, Spinner, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import Ddl from './Ddl.svelte'
  import Elapsed from './Elapsed.svelte'
  import Environment from './Production.svelte'
  import Filters from './Filters.svelte'
  import Grid from './Grid.svelte'
  import ResultActions from './ResultActions.svelte'
  import RowMenu from './RowMenu.svelte'
  import TableDesigner from './objects/TableDesigner.svelte'
  import { app } from '$lib/app/app.svelte'
  import { DropdownMenu, Select } from '$lib/ui'
  import Ban from '@lucide/svelte/icons/ban'
  import Eye from '@lucide/svelte/icons/eye'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import FilterX from '@lucide/svelte/icons/funnel-x'
  import Settings from '@lucide/svelte/icons/settings-2'
  import { layout } from './format'
  import type { Mark } from './grid'
  import { databases, rowId, type TableTab } from './state.svelte'
  import { forChat, show, tableName } from './sql'
  import {
    engines,
    type ForeignKey,
    type Operator,
    type Profile,
    type Row,
    type Scalar,
    type Sort
  } from './types'

  let {
    tab,
    profile,
    resultRows,
    resultSort,
    onResultSort
  }: {
    tab: TableTab
    profile: Profile
    resultRows?: Row[]
    resultSort?: Sort
    onResultSort?: (sort: Sort) => void
  } = $props()
  let grid = $state<Grid>()

  const table = $derived(databases.info(tab))
  const session = $derived(databases.session(tab.connection)!)
  const columns = $derived(tab.columns)
  const editable = $derived(
    !profile.readonly && table?.kind === 'table' && columns.some((c) => c.primary)
  )
  const base = $derived(resultRows ?? tab.rows)
  const rows = $derived(tab.inserts.length ? [...tab.inserts.map((i) => i.row as Row), ...base] : base)
  const sort = $derived<Sort>(
    tab.queryResult
      ? (resultSort ?? null)
      : tab.sort
        ? { column: tab.names.indexOf(tab.sort.column), desc: tab.sort.desc }
        : null
  )
  $effect(() => {
    if (!tab.interval || tab.view !== 'data' || tab.queryResult || !profile.unlocked) return
    const timer = setInterval(() => {
      if (
        !tab.loading &&
        !tab.pending &&
        !tab.applying &&
        !document.querySelector('[data-cell-input],dialog[open],[role=dialog]')
      )
        void databases.load(tab)
    }, tab.interval * 1000)
    return () => clearInterval(timer)
  })
  const name = $derived(tableName({ name: tab.table, schema: tab.schema }, profile.engine))
  const failure = $derived(Object.values(tab.failures)[0])

  $effect(() => {
    if (tab.queryResult) return
    const ready = profile.unlocked
    if (tab.view === 'data' && ready)
      untrack(() => !tab.loaded && !tab.loading && void databases.load(tab))
    if (tab.view === 'ddl' && ready) untrack(() => void databases.loadDdl(tab))
  })

  function mark(row: Row): Mark | undefined {
    if (!tab.pending) return
    const insert = tab.inserts.find((i) => i.row === row)
    if (insert) return { state: 'new', error: tab.failures[insert.id] }
    const key = databases.keyOf(tab, row)
    if (!key) return
    const id = rowId(key)
    if (tab.deletes[id]) return { state: 'deleted', error: tab.failures[id] }
    const edit = tab.edits[id]
    if (edit)
      return {
        state: 'changed',
        values: Object.fromEntries(
          Object.entries(edit.values).map(([n, v]) => [tab.names.indexOf(n), v])
        ),
        error: tab.failures[id]
      }
  }
  /** Rows as shown, with unsaved values. */
  const current = (row: Row): Row => {
    const m = mark(row)
    return tab.names.map((_, i) => (m?.values && i in m.values ? m.values[i] : (row[i] ?? null)))
  }
  function reload() {
    tab.page = 1
    tab.scroll.top = 0
    grid?.reset()
    void databases.load(tab)
  }
  function filterBy(column: string, operator: Operator, value: Scalar = '') {
    if (tab.queryResult) {
      void databases.openTable(tab.connection, tab.table, tab.schema, [
        {
          column: tab.fields[tab.names.indexOf(column)]?.orgName || column,
          operator,
          value: show(value)
        }
      ])
      return
    }
    tab.custom = false
    tab.filters.push({ column, operator, value: value === null ? '' : show(value) })
    if (value !== '' || operator === 'null' || operator === 'notnull') reload()
    else databases.focus = { target: 'filter', at: Date.now() }
  }
  function follow(key: ForeignKey, value: Scalar) {
    void databases.openTable(tab.connection, key.table, key.schema, [
      { column: key.to, operator: 'equals', value: show(value) }
    ])
  }
  function addRow(from?: Row) {
    const row = databases.insert(tab, from)
    if (!row) return
    tab.scroll.top = 0
    void grid?.startRow(row)
  }
  const statement = () => session.ask<string>('get-rows-query', { source: databases.source(tab) })
  async function openQuery() {
    try {
      const query = databases.newQuery(tab.connection, await statement())
      if (query) query.schema = tab.schema
    } catch (e) {
      app.error(e)
    }
  }

  export async function send(picked?: Row[]) {
    const chosen = picked ?? (tab.selected.size ? rows.filter((r) => tab.selected.has(r)) : tab.rows)
    void databases.ask(
      ...forChat(
        profile,
        await statement(),
        tab.names,
        chosen.slice(0, 50).map(current),
        picked || tab.selected.size ? chosen.length : (tab.total ?? chosen.length),
        engines[profile.engine].label
      )
    )
  }
  export function filter() {
    if (!table?.columns.length) return
    tab.view = 'data'
    tab.custom = false
    if (!tab.filters.length)
      tab.filters.push({
        column: table.columns.find((c) => !c.primary)?.name ?? table.columns[0].name,
        operator: 'equals',
        value: ''
      })
    databases.focus = { target: 'filter', at: Date.now() }
  }
  export function refresh() {
    tab.ddl = null
    void session
      .read([tab.schema])
      .then(() => databases.load(tab))
      .catch((e) => app.error(e))
    if (tab.view === 'ddl') void databases.loadDdl(tab)
  }
  function page(delta: number) {
    tab.page += delta
    tab.scroll.top = 0
    grid?.reset()
    void databases.load(tab)
  }
  const views = [
    { id: 'data', label: 'Data' },
    { id: 'structure', label: 'Structure' },
    { id: 'ddl', label: 'DDL' }
  ] as const
</script>

<div class="flex h-full min-h-0 flex-col">
  {#if !tab.queryResult}
    <div class="flex h-11 shrink-0 items-center gap-1 border-b px-2 text-xs">
      <div role="tablist" aria-label="Table views" class="flex gap-0.5">
        {#each views.filter((v) => v.id === 'data' || (v.id === 'ddl' ? session.can.tableDdl : table?.kind !== 'view')) as view (view.id)}
          <button
            animate:flip
            transition:slide
            role="tab"
            aria-selected={tab.view === view.id}
            class={[
              'h-7 rounded-md px-2.5 font-medium transition-colors',
              tab.view === view.id
                ? 'bg-selected text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            ]}
            onclick={() => (tab.view = view.id)}>{view.label}</button
          >
        {/each}
      </div>
      <span class="ml-2 flex min-w-0 items-center gap-2 text-faint"
        ><span class="truncate">{profile.name}</span><Environment
          environment={profile.environment}
        /></span
      >
      <div class="ml-auto flex shrink-0 items-center gap-0.5">
        {#if tab.view === 'data'}
          <span
            transition:fade
            class="mr-2 flex items-center gap-2 text-muted-foreground tabular"
            aria-live="polite"
          >
            {#if tab.loading === 'first'}<Spinner /><Elapsed since={tab.since} />
            {:else if tab.selected.size}<span in:fade class="text-foreground"
                >{tab.selected.size.toLocaleString('en')} selected</span
              >
            {:else if tab.loaded}{tab.total === null
                ? tab.rows.length.toLocaleString('en') + (tab.more ? '+' : '')
                : tab.total.toLocaleString('en')}
              {tab.total === 1 ? 'row' : 'rows'}{/if}
          </span>
          <Tip text="Filter rows" keys="Ctrl F">
            {#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Filter rows"
                aria-pressed={tab.filters.length > 0}
                onclick={filter}><Filter /></Button
              >{/snippet}
          </Tip>
          {#if editable}
            <Tip text="Add row" keys="Alt I">
              {#snippet children({ props })}<Button
                  {...props}
                  data-add-row
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Add row"
                  disabled={!tab.loaded}
                  onclick={() => addRow()}><Plus /></Button
                >{/snippet}
            </Tip>
          {/if}
          <Tip text="Open as query">
            {#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Open as query"
                onclick={openQuery}><Code /></Button
              >{/snippet}
          </Tip>
        {/if}
        <Tip text="Reload" keys="Alt R">
          {#snippet children({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label="Reload"
              onclick={refresh}><Refresh /></Button
            >{/snippet}
        </Tip>
        {#if tab.view === 'data'}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              {#snippet child({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Table options"><Settings /></Button
                >{/snippet}
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end">
              <DropdownMenu.Item
                onSelect={() => {
                  tab.custom = !tab.custom
                  reload()
                }}
                >{#if tab.custom}<Filter />Use visual filters{:else}<Code />Write a WHERE clause{/if}</DropdownMenu.Item
              >
              {#if tab.hidden.length}<DropdownMenu.Item onSelect={() => (tab.hidden = [])}
                  ><Eye />Show all columns ({tab.hidden.length} hidden)</DropdownMenu.Item
                >{/if}
              <DropdownMenu.Separator />
              <DropdownMenu.Label>Refresh automatically</DropdownMenu.Label>
              {#each [0, 5, 10, 30, 60, 300] as seconds (seconds)}
                <DropdownMenu.Item onSelect={() => (tab.interval = seconds)}
                  >{seconds
                    ? 'Every ' + seconds + ' seconds'
                    : 'Off'}{#if tab.interval === seconds}<span in:fade class="ml-auto text-faint"
                      >Current</span
                    >{/if}</DropdownMenu.Item
                >
              {/each}
            </DropdownMenu.Content>
          </DropdownMenu.Root>
          <ResultActions
            source={databases.source(tab)}
            schema={tab.schema}
            tabUid={tab.key}
            hidden={tab.hidden}
            connection={profile.id}
            {columns}
            {rows}
            selected={tab.selected}
            engine={profile.engine}
            table={name}
            onchat={(picked) => send(tab.selected.size ? picked : undefined)}
          />
        {:else if tab.view === 'ddl' && tab.ddl}
          <Tip text="Copy definition">
            {#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Copy definition"
                onclick={() => databases.copy(layout(tab.ddl!))}><Copy /></Button
              >{/snippet}
          </Tip>
        {/if}
      </div>
    </div>
  {/if}
  {#if !profile.unlocked}
    <Empty
      icon={Lock}
      title="{profile.name} is locked"
      text="Enter its password to load the table."
    >
      <Button
        size="sm"
        disabled={databases.unlocking === profile.id}
        onclick={() => databases.unlock(profile.id)}
        >{databases.unlocking === profile.id ? 'Unlocking' : 'Unlock'}</Button
      >
    </Empty>
  {:else if tab.view === 'structure'}
    <TableDesigner
      connection={tab.connection}
      schema={tab.schema}
      table={tab.table}
      modified={(value) => (tab.modified = value)}
      created={(name) => {
        tab.table = name
        tab.loaded = false
        tab.ddl = null
      }}
    />
  {:else if tab.view === 'ddl'}
    {#if tab.ddl !== null}{#key tab.ddl}<Ddl sql={tab.ddl} engine={profile.engine} />{/key}
    {:else if tab.ddlError}<Empty
        icon={Alert}
        title="The definition is not available"
        text={tab.ddlError}
        ><Button variant="secondary" size="sm" onclick={() => databases.loadDdl(tab)}>Try again</Button
        ></Empty
      >
    {:else}<div in:fade class="m-auto"><Spinner /></div>{/if}
  {:else}
    {#if tab.custom}
      <form
        transition:slide
        class="flex items-center gap-2 border-b px-3 py-1.5 text-xs"
        onsubmit={(e) => {
          e.preventDefault()
          reload()
        }}
      >
        <span class="font-mono text-muted-foreground">WHERE</span>
        <input
          aria-label="WHERE condition"
          placeholder="Enter a SQL condition"
          class="h-7 grow rounded-md bg-well px-2 font-mono"
          bind:value={tab.raw}
        />
        <Button type="submit" size="sm" variant="secondary">Apply</Button>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => {
            tab.custom = false
            reload()
          }}>Visual filters</Button
        >
      </form>
    {:else if tab.filters.length && table}<Filters {tab} {table} onapply={reload} />{/if}
    {#if tab.error}
      <div transition:fade class="flex shrink-0 items-start gap-2.5 border-b px-4 py-3" role="alert">
        <Alert class="mt-0.5 size-4 text-destructive" />
        <pre
          class="min-w-0 grow font-mono text-xs leading-5 whitespace-pre-wrap text-destructive select-text">{tab.error}</pre>
        <Button variant="secondary" size="sm" onclick={refresh}>Try again</Button>
      </div>
    {/if}
    <div in:fade class="relative min-h-0 grow">
      {#if tab.names.length}
        <Grid
          bind:this={grid}
          label="Rows of {profile.id} {name}"
          {columns}
          {rows}
          {mark}
          {editable}
          added={tab.inserts.length}
          {sort}
          memory={tab.scroll}
          bind:selected={() => tab.selected, (value) => (tab.selected = value)}
          onsort={(value) => {
            if (tab.queryResult) return onResultSort?.(value)
            tab.sort = value ? { column: tab.names[value.column], desc: value.desc } : null
            tab.scroll.top = 0
            reload()
          }}
          onedit={(row, column, value) => databases.change(tab, row, column, value)}
          onerase={(list) => databases.erase(tab, list)}
          connection={tab.connection}
          hidden={tab.hidden}
          offset={(tab.page - 1) * tab.size}
          oninsert={() => databases.insert(tab)}
          onfollow={follow}
        >
          {#snippet menu(place)}
            {const column = $derived(columns[place.column])}
            {const state = $derived(mark(place.row)?.state)}
            {#if editable}
              <ContextMenu.Item
                disabled={state === 'deleted'}
                onSelect={() =>
                  setTimeout(() => void grid?.edit(rows.indexOf(place.row), place.column), 60)}
                ><Pencil />Edit value<span class="ml-auto"><Kbd keys="⏎" /></span></ContextMenu.Item
              >
              <ContextMenu.Item
                disabled={state === 'deleted' || place.value === null}
                onSelect={() => databases.change(tab, place.row, place.column, null)}
                ><Ban />Set to NULL<span class="ml-auto"><Kbd keys="Del" /></span
                ></ContextMenu.Item
              >
            {/if}
            {#if column.foreign && place.value !== null && place.value !== undefined}
              <ContextMenu.Item onSelect={() => follow(column.foreign!, place.value!)}
                ><ArrowRight /><span class="truncate">Open {column.foreign.table} {place.value}</span
                ></ContextMenu.Item
              >
            {/if}
            {#if place.value !== undefined}
              <ContextMenu.Item
                onSelect={() =>
                  filterBy(column.name, place.value === null ? 'null' : 'equals', place.value)}
                ><Filter />Show only this value</ContextMenu.Item
              >
              <ContextMenu.Item
                onSelect={() =>
                  filterBy(column.name, place.value === null ? 'notnull' : 'not', place.value)}
                ><FilterX />Hide this value</ContextMenu.Item
              >
            {/if}
            <ContextMenu.Separator />
            <RowMenu
              {place}
              {columns}
              engine={profile.engine}
              table={name}
              values={current}
              onchat={(picked) => send(picked)}
            />
            {#if editable}
              <ContextMenu.Separator />
              <ContextMenu.Item onSelect={() => setTimeout(() => addRow(current(place.row)), 60)}
                ><CopyPlus />Duplicate row</ContextMenu.Item
              >
              {#if state === 'changed'}
                <ContextMenu.Item
                  onSelect={() => databases.revert(tab, rowId(databases.keyOf(tab, place.row)))}
                  ><Undo />Undo changes to this row</ContextMenu.Item
                >
              {/if}
              <ContextMenu.Item
                tone={state === 'deleted' ? 'default' : 'danger'}
                onSelect={() => databases.erase(tab, place.rows)}
                >{#if state === 'deleted'}<Undo />Keep{:else}<Trash />Delete{/if}
                {place.rows.length === 1 ? 'row' : place.rows.length + ' rows'}</ContextMenu.Item
              >
            {/if}
          {/snippet}
          {#snippet header(index)}
            {#if !tab.queryResult && tab.names.length - tab.hidden.length > 1}<ContextMenu.Item
                onSelect={() => tab.hidden.push(tab.names[index])}><EyeOff />Hide column</ContextMenu.Item
              >{/if}
            {#if tab.hidden.length}<ContextMenu.Item onSelect={() => (tab.hidden = [])}
                ><Eye />Show hidden columns</ContextMenu.Item
              >{/if}
            <ContextMenu.Item
              onSelect={() => setTimeout(() => filterBy(tab.names[index], 'equals'), 60)}
              ><Filter />Filter by {tab.names[index]}</ContextMenu.Item
            >
          {/snippet}
        </Grid>
        {#if !rows.length && tab.loaded && !tab.loading}
          <div transition:fade class="pointer-events-none absolute inset-x-0 top-24 flex">
            <Empty
              title={tab.queryResult
                ? 'No matching rows'
                : tab.filters.length || tab.custom
                  ? 'No rows match these filters'
                  : name + ' is empty'}
            >
              <div class="pointer-events-auto">
                {#if tab.filters.length || tab.custom}<Button
                    variant="secondary"
                    size="sm"
                    onclick={() => {
                      tab.filters = []
                      tab.raw = ''
                      reload()
                    }}>Clear filters</Button
                  >{:else if editable}<Button variant="secondary" size="sm" onclick={() => addRow()}
                    >Add the first row</Button
                  >{/if}
              </div>
            </Empty>
          </div>
        {/if}
      {:else if tab.loading}
        <div in:fade class="grid h-full place-items-center"><Spinner class="size-5" /></div>
      {/if}
    </div>
    {#if !tab.queryResult && tab.loaded}
      <div in:fade class="flex h-9 items-center gap-2 border-t px-3 text-xs text-muted-foreground">
        <Select
          aria-label="Rows per page"
          class="h-7 w-28 text-xs"
          options={[100, 500, 1000, 5000].map((n) => ({ value: String(n), label: n + ' rows' }))}
          bind:value={() => String(tab.size), (v) => (tab.size = Number(v))}
          onChange={reload}
        />
        {#if tab.interval}<span in:fade>Refresh every {tab.interval}s</span>{/if}
        <span class="ml-auto tabular">{tab.elapsed} ms</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={tab.page <= 1 || !!tab.loading}
          onclick={() => page(-1)}>Previous</Button
        >
        Page {tab.page}{tab.total !== null ? ' of ' + Math.max(1, Math.ceil(tab.total / tab.size)) : ''}
        <Button size="sm" variant="ghost" disabled={!tab.more || !!tab.loading} onclick={() => page(1)}
          >Next</Button
        >
      </div>
    {/if}
    {#if tab.pending}
      <div in:fade class="flex h-11 shrink-0 items-center gap-2 border-t px-3 text-xs" role="status">
        <span class="shrink-0 font-medium text-waiting tabular"
          >{tab.pending} unsaved {tab.pending === 1 ? 'change' : 'changes'}</span
        >
        {#if failure}<span transition:fade class="truncate text-destructive" title={failure}
            >{failure}</span
          >{/if}
        <div class="ml-auto flex shrink-0 gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            disabled={tab.applying}
            onclick={() => databases.discard(tab)}>Discard</Button
          >
          <Button
            size="sm"
            disabled={tab.applying}
            onclick={() => (databases.dialog = { kind: 'review', tab })}
            >Review and save<span class="text-2xs opacity-60">Ctrl S</span></Button
          >
        </div>
      </div>
    {:else if tab.loaded && table && !editable}
      <p in:fade class="flex h-7 shrink-0 items-center border-t px-3 text-xs text-faint">
        {table.kind === 'view'
          ? 'Views are read-only here.'
          : 'No primary key, so rows cannot be edited here.'}
      </p>
    {/if}
  {/if}
</div>
