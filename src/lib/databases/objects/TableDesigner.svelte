<script module lang="ts">
  class TableDraft {
    before = $state.raw<Design>()
    current = $state<Design>()
    busy = $state(false)
    page = $state('Columns')
    error = $state('')
    engines = $state.raw<string[]>([])
    collations = $state.raw<string[]>([])
  }
  const drafts = new WeakMap<object, TableDraft>()
</script>

<script lang="ts">
  import { untrack, onMount } from 'svelte'
  import { Button, Input, Select, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { databases, dismissed } from '../state.svelte'
  import Ddl from '../Ddl.svelte'
  import Columns from './Columns.svelte'
  import Keys from './Keys.svelte'
  import ChangeBar from './ChangeBar.svelte'
  import { alter, readDesign, options, type Design } from './table'
  let {
    connection,
    schema,
    table,
    created,
    modified
  }: {
    connection: string
    schema: string
    table: string
    created?: (name: string) => void
    modified?: (value: boolean) => void
  } = $props()
  const session = $derived(databases.session(connection)!)
  const owner = untrack(() => databases.tab)
  const draft = (owner && drafts.get(owner)) ?? new TableDraft()
  const can = $derived(session.can),
    d = $derived(draft.current)
  const pages = $derived([
    'Columns',
    ...(can.indexes ? ['Indexes'] : []),
    ...(can.foreigns ? ['Foreign keys'] : []),
    ...(can.tableCheck ? ['Checks'] : []),
    ...(table || can.comment || can.engines || can.collations ? ['Options'] : []),
    ...(can.tableDdl && table && owner?.kind !== 'table' ? ['DDL'] : [])
  ])
  const diff = $derived(d && draft.before ? alter(draft.before, d) : null)
  const changed = $derived(
    new Set([...(diff?.additions ?? []), ...(diff?.changes ?? [])].map((f) => f._antares_id))
  )
  const dirty = $derived(
    !!diff &&
      !!(
        changed.size ||
        diff.deletions.length ||
        Object.keys(diff.options).length ||
        [diff.indexChanges, diff.foreignChanges, diff.checkChanges].some(
          (group) => group && (group.additions.length || group.changes.length || group.deletions.length)
        )
      )
  )
  $effect(() => {
    modified?.(dirty)
    if (!owner) return
    if (dirty || draft.busy) drafts.set(owner, draft)
    else drafts.delete(owner)
  })
  const message = (e: unknown) => (dismissed(e) ? '' : e instanceof Error ? e.message : String(e))
  function discard() {
    draft.current = structuredClone(draft.before)
    draft.error = ''
  }
  async function load(name = table) {
    draft.error = ''
    try {
      await session.open(schema)
      const [design, engines, collations, defaultCollation] = await Promise.all([
        readDesign(session, schema, name),
        can.engines ? session.ask<{ name: string; isDefault: boolean }[]>('get-engines') : [],
        can.collations ? session.ask<{ collation: string }[]>('get-collations') : [],
        can.collations && !name ? session.ask<string>('get-default-collation') : ''
      ])
      draft.engines = engines.map((e) => e.name)
      draft.collations = collations.map((c) => c.collation)
      if (!name && can.engines) design.options.engine = engines.find((e) => e.isDefault)?.name
      if (!name && can.collations) design.options.collation = defaultCollation ?? ''
      draft.before = design
      discard()
    } catch (e) {
      draft.error = message(e)
    }
  }
  onMount(() => {
    if (!draft.current) void load()
  })
  async function save() {
    if (!d || !dirty || draft.busy) return
    const name = d.options.name
    if (!name?.trim() || !d.fields.length || d.fields.some((f) => !f.name.trim())) {
      draft.error = 'Name the table and each column. Add at least one column.'
      return
    }
    if (
      d.indexes.some((k) => !k.fields.length || !k.name.trim()) ||
      d.foreigns.some((k) => !k.refField || !k.refTable || !k.field) ||
      d.checks.some((k) => !k.clause.trim())
    ) {
      draft.error = 'Complete each index, foreign key and check.'
      return
    }
    draft.busy = true
    draft.error = ''
    try {
      await session.ask(table ? 'alter-table' : 'create-table', table ? diff : d)
      draft.before = $state.snapshot(d)
      modified?.(false)
      if (owner) drafts.delete(owner)
      if (owner?.kind === 'table') {
        owner.ddl = null
        if (!owner.pending) owner.loaded = false
      }
      if (table !== name) created?.(name)
      await session.read([schema])
      await load(name)
    } catch (e) {
      draft.error = message(e)
    } finally {
      draft.busy = false
    }
  }
</script>

{#if !d}
  <div class="m-auto flex items-center gap-2 text-sm" in:fade>
    {#if draft.error}{draft.error}<Button variant="secondary" onclick={() => load()}>Try again</Button
      >{:else}<Spinner />Loading table...{/if}
  </div>
{:else}
  <div class="flex min-h-0 grow flex-col text-sm" in:fade>
    <div inert={draft.busy} class="flex min-h-0 grow flex-col">
      {#if !table}<label class="flex items-center gap-3 border-b px-3 py-2 text-muted-foreground"
          >Name<Input
            aria-label="Table name"
            class="max-w-72 font-mono"
            placeholder="Table name"
            bind:value={d.options.name}
          /></label
        >{/if}
      <nav class="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-3 py-1.5">
        {#each pages as page}<Button
            size="sm"
            variant={draft.page === page ? 'secondary' : 'ghost'}
            onclick={() => (draft.page = page)}>{page}</Button
          >{/each}
      </nav>
      {#key draft.page}
        <div class="arrive flex min-h-0 grow flex-col">
          {#if draft.page === 'Columns'}
            <Columns {d} {can} collations={draft.collations} {changed} fresh={!table} />
          {:else if draft.page === 'Options'}
            <div class="grid max-w-lg gap-3 overflow-auto p-4 text-xs text-muted-foreground">
              {#if table}<label>Name<Input aria-label="Table name" bind:value={d.options.name} /></label
                >{/if}
              {#if can.comment}<label>Comment<Input bind:value={d.options.comment} /></label>{/if}
              {#if can.engines}<label
                  >Engine<Select
                    options={options(draft.engines)}
                    bind:value={d.options.engine}
                  /></label
                >{/if}
              {#if can.collations}<label
                  >Collation<Select
                    options={options(draft.collations)}
                    bind:value={d.options.collation}
                  /></label
                >{/if}
              {#if can.autoIncrement && d.options.autoIncrement != null}<label
                  >Auto increment<Input
                    type="number"
                    min="1"
                    bind:value={d.options.autoIncrement}
                  /></label
                >{/if}
            </div>
          {:else if draft.page === 'DDL'}
            {#key draft.before}
              {#await session.ask<string>('get-table-ddl', { schema, table })}<div class="m-auto">
                  <Spinner />
                </div>
              {:then sql}<Ddl {sql} engine={session.engine} />
              {:catch e}<p class="p-3 text-destructive">{message(e)}</p>{/await}
            {/key}
          {:else}<Keys {d} {session} page={draft.page} />{/if}
        </div>
      {/key}
    </div>
    <ChangeBar
      {dirty}
      {save}
      {discard}
      error={draft.error}
      busy={draft.busy}
      disabled={databases.profile(connection)?.readonly}
    />
  </div>
{/if}

<style>
  label:not(.flex) {
    display: grid;
    gap: 4px;
  }
</style>
