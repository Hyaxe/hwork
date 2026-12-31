<script lang="ts">
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import Check from '@lucide/svelte/icons/check'
  import Alert from '@lucide/svelte/icons/circle-alert'
  import TableView from './TableView.svelte'
  import Plan from './query/Plan.svelte'
  import Chart from './query/Chart.svelte'
  import Graph from '@lucide/svelte/icons/chart-column'
  let chart = $state(false)
  import { Button, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import Elapsed from './Elapsed.svelte'
  import Grid from './Grid.svelte'
  import ResultActions from './ResultActions.svelte'
  import RowMenu from './RowMenu.svelte'
  import { databases, type QueryTab } from './state.svelte'
  import { forChat, show } from './sql'
  import { engines, type Profile, type Row, type Scalar } from './types'

  let {
    tab,
    profile,
    goto
  }: { tab: QueryTab; profile: Profile; goto: (from: number, to: number) => void } = $props()

  const outcome = $derived(tab.outcome)
  const result = $derived(outcome?.result)
  const selected = $derived(outcome?.grid?.selected ?? outcome?.selected ?? new Set<Row>())

  const compare = (a: Scalar, b: Scalar) =>
    a === b
      ? 0
      : a === null
        ? 1
        : b === null
          ? -1
          : typeof a === 'number' && typeof b === 'number'
            ? a - b
            : String(a).localeCompare(String(b), 'en', { numeric: true })
  const rows = $derived.by<Row[]>(() => {
    if (!result || !outcome) return []
    const words = outcome.filter.toLowerCase().split(/\s+/).filter(Boolean)
    let list = words.length
      ? result.rows.filter((row) => {
          const text = row.map(show).join('\u0001').toLowerCase()
          return words.every((w) => text.includes(w))
        })
      : result.rows
    const { sort } = outcome
    if (sort)
      list = list.toSorted((a, b) => compare(a[sort.column], b[sort.column]) * (sort.desc ? -1 : 1))
    return list
  })

  export function send(picked?: Row[]) {
    const columns = result?.columns ?? []
    const chosen = picked ?? (selected.size ? rows.filter((r) => selected.has(r)) : rows)
    void databases.ask(
      ...forChat(
        profile,
        outcome?.sql ?? tab.sql,
        columns,
        chosen,
        chosen.length,
        engines[profile.engine].label
      )
    )
  }
  function fix() {
    const problem = outcome?.problem
    if (!problem?.suggestion || problem.from === undefined || problem.to === undefined) return
    if (tab.sql.slice(problem.from, problem.to) !== problem.found) return
    tab.sql = tab.sql.slice(0, problem.from) + problem.suggestion + tab.sql.slice(problem.to)
    goto(problem.from, problem.from)
    tab.selection = { from: problem.from, to: problem.from }
    void databases.run(tab)
  }
  const stale = $derived(
    outcome?.problem?.found !== undefined &&
      tab.sql.slice(outcome.problem.from, outcome.problem.to) !== outcome.problem.found
  )
  const line = $derived(
    outcome?.problem?.from === undefined ? 0 : tab.sql.slice(0, outcome.problem.from).split('\n').length
  )
  const count = (n: number, noun: string) => n.toLocaleString('en') + ' ' + noun + (n === 1 ? '' : 's')
</script>

{#snippet summary()}
  {#if tab.running}
    <span in:fade class="flex items-center gap-2 text-secondary-foreground"
      ><Spinner />{tab.running.steps > 1
        ? 'Running ' + tab.running.steps + ' statements'
        : 'Running'}<span class="text-muted-foreground"><Elapsed since={tab.running.since} /></span
      ></span
    >
  {:else if result && result.columns.length}
    <span in:fade class="shrink-0 text-secondary-foreground tabular"
      >{rows.length === result.rows.length
        ? count(rows.length, 'row')
        : rows.length.toLocaleString('en') + ' of ' + count(result.rows.length, 'row')}</span
    >
    <span in:fade class="shrink-0 text-faint tabular">{result.elapsed} ms</span>
    {#if result.affected}<span in:fade>{count(result.affected, 'row')} changed</span>{/if}
    {#if result.truncated}<span
        transition:fade
        class="truncate text-waiting"
        title="The result was cut off. Add a WHERE, LIMIT or OFFSET to reach other rows."
        >Result cut off, more rows exist</span
      >{/if}
    {#if selected.size}<span transition:fade class="shrink-0 text-foreground tabular"
        >{selected.size.toLocaleString('en')} selected</span
      >{/if}
  {/if}
{/snippet}

<section class="flex h-full min-h-0 flex-col" aria-label="Results">
  {#if tab.outcomes.length > 1}
    <div
      transition:fade
      role="tablist"
      aria-label="Statements"
      class="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b px-2"
    >
      {#each tab.outcomes as item, index (item)}
        <button
          role="tab"
          aria-selected={item === outcome}
          class={[
            'flex h-6 max-w-52 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs',
            item === outcome
              ? 'bg-selected text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          ]}
          title={item.sql}
          onclick={() => {
            chart = false
            tab.shown = index
          }}
        >
          {#if item.problem}<Alert class="size-3 text-destructive" />{/if}
          <span class="text-faint tabular">{index + 1}</span><span class="truncate font-mono font-[350]"
            >{item.sql.replace(/\s+/g, ' ').slice(0, 60)}</span
          >
        </button>
      {/each}
    </div>
  {/if}

  {#if tab.running || result?.columns.length}
    <div
      transition:fade
      class="flex h-9 shrink-0 items-center gap-3 border-b pr-2 pl-4 text-xs"
      aria-live="polite"
    >
      {@render summary()}
      {#if !tab.running && result?.columns.length && outcome}
        <div transition:fade class="ml-auto flex min-w-0 items-center gap-0.5">
          <label
            class="mr-1 flex h-7 w-44 min-w-0 items-center gap-1.5 rounded-md px-2 text-faint focus-within:bg-muted hover:bg-muted"
          >
            <Search class="size-3.5" />
            <input
              bind:value={outcome.filter}
              data-find-rows
              placeholder="Find in rows"
              aria-label="Find in rows"
              class="w-full min-w-0 bg-transparent text-foreground outline-none placeholder:text-faint"
              onkeydown={(e) => e.key === 'Escape' && (outcome!.filter = '')}
            />
            {#if outcome.filter}<button
                transition:fade
                aria-label="Clear"
                class="hover:text-foreground"
                onclick={() => (outcome!.filter = '')}><X class="size-3" /></button
              >{/if}
          </label>
          {#if rows.length}<Button
              variant="ghost"
              size="icon-sm"
              aria-label="Chart"
              aria-pressed={chart}
              onclick={() => (chart = !chart)}><Graph /></Button
            >{/if}
          <ResultActions
            source={{ type: 'query', query: outcome.query }}
            schema={outcome.schema}
            tabUid={tab.key}
            owner={tab}
            connection={profile.id}
            columns={outcome.columns}
            {rows}
            {selected}
            engine={profile.engine}
            onchat={(picked) => send(picked)}
          />
        </div>
      {/if}
    </div>
  {/if}

  <div class="flex min-h-0 grow flex-col">
    {#if tab.running}
      <p in:fade class="m-auto text-sm text-faint">Waiting for results</p>
    {:else if outcome?.plan}
      <Plan plan={outcome.plan} />
    {:else if outcome?.saved}
      <p in:fade class="m-auto text-sm text-muted-foreground">
        Changes saved. Run the query again to see the current rows.
      </p>
    {:else if outcome?.problem}
      {const problem = $derived(outcome.problem)}
      <div in:fade class="overflow-auto p-4" role="alert">
        <div class="flex items-start gap-2.5">
          <Alert class="mt-0.5 size-4 text-destructive" />
          <div class="min-w-0 grow">
            <p class="text-sm font-medium">{profile.name} rejected statement {tab.shown + 1}</p>
            <pre class="mt-2 whitespace-pre-wrap font-mono text-xs select-text">{outcome.sql}</pre>
            <pre
              class="mt-1.5 font-mono font-[350] text-xs leading-5 whitespace-pre-wrap text-destructive select-text">{problem.message}</pre>
            {#if problem.found && !stale}
              {const start = $derived(tab.sql.lastIndexOf('\n', problem.from! - 1) + 1)}
              {const end = $derived(tab.sql.indexOf('\n', problem.from!))}
              <button
                transition:fade
                class="mt-3 flex max-w-full items-baseline gap-3 rounded-md bg-well px-3 py-2 text-left font-mono font-[350] text-xs hover:bg-muted"
                title="Go to line {line}"
                onclick={() => goto(problem.from!, problem.to!)}
                ><span class="text-faint tabular">{line}</span><span
                  class="min-w-0 truncate text-secondary-foreground"
                  >{tab.sql.slice(start, problem.from)}<span
                    class="bg-destructive/14 text-foreground underline decoration-destructive decoration-wavy underline-offset-4"
                    >{problem.found}</span
                  >{tab.sql.slice(problem.to, end < 0 ? undefined : end)}</span
                ></button
              >
            {/if}
            <div class="mt-3 flex flex-wrap gap-2">
              {#if problem.suggestion && !stale}<Button variant="secondary" size="sm" onclick={fix}
                  >Replace with <span class="font-mono font-[350]">{problem.suggestion}</span> and run</Button
                >{/if}
              {#if problem.found && !stale}<Button
                  variant="ghost"
                  size="sm"
                  onclick={() => goto(problem.from!, problem.to!)}>Go to line {line}</Button
                >{/if}
              <Button
                variant="ghost"
                size="sm"
                onclick={() =>
                  databases.ask(
                    {
                      kind: 'query',
                      title: `Failing query on ${profile.name} (${engines[profile.engine].label})`,
                      lang: 'sql',
                      text: outcome!.sql
                    },
                    { kind: 'error', title: 'Database error', lang: 'text', text: problem.message }
                  )}>Ask in chat</Button
              >
            </div>
          </div>
        </div>
      </div>
    {:else if outcome?.cancelled}
      <p in:fade class="m-auto p-6 text-center text-sm text-muted-foreground">
        Cancelled. Check for changes before running again.
      </p>
    {:else if result && outcome && result.columns.length}
      {#key outcome}
        {#if chart && rows.length}
          <Chart {rows} columns={outcome.columns} />
        {:else if outcome.grid}
          <TableView
            tab={outcome.grid}
            {profile}
            resultRows={rows}
            resultSort={outcome.sort}
            onResultSort={(value) => (outcome!.sort = value)}
          />
        {:else}
          <Grid
            label="Query result {result.columns.join(',')}"
            columns={outcome.columns}
            {rows}
            memory={outcome.view}
            sort={outcome.sort}
            onsort={(sort) => (outcome!.sort = sort)}
            bind:selected={() => outcome!.selected, (value) => (outcome!.selected = value)}
          >
            {#snippet menu(place)}<RowMenu
                {place}
                columns={outcome!.columns}
                engine={profile.engine}
                onchat={(picked) => send(picked)}
              />{/snippet}
          </Grid>
        {/if}
        {#if !rows.length && !outcome.grid}
          <p transition:fade class="absolute inset-x-0 mt-20 text-center text-sm text-muted-foreground">
            {result.rows.length ? 'No rows match.' : 'The query returned no rows.'}
          </p>
        {/if}
      {/key}
    {:else if result && outcome}
      <div in:fade class="m-auto flex flex-col items-center gap-1 p-6 text-center">
        <Check class="mb-2 size-5 text-positive" />
        <p class="text-base font-medium">
          {result.affected ? count(result.affected, 'row') + ' changed' : 'Statement completed'}
        </p>
        <p class="text-sm text-muted-foreground tabular">{result.elapsed} ms</p>
      </div>
    {:else if !tab.running}
      <p in:fade class="m-auto p-6 text-center text-sm text-faint">
        Results appear here. Ctrl Enter runs the statement at the cursor.
      </p>
    {/if}
  </div>
</section>
