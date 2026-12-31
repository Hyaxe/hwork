<script lang="ts">
  import { untrack } from 'svelte'
  import type { Session } from '../sessions.svelte'
  import { databases } from '../state.svelte'
  import { Button, Input, Select, Spinner } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { options, words, task, message, print } from './helpers'
  import {
    compareSchemas,
    DEFAULT_DIFF_OPTIONS,
    areComparable
  } from 'common/libs/schemaDiff/compareSchemas'
  import { proposeRenames } from 'common/libs/schemaDiff/renames'
  import { migrationItems, defaultSelection, setSelected } from 'common/libs/schemaDiff/migrationItems'
  import type {
    SnapshotPair,
    DiffRename,
    DiffOptions,
    DataChecks,
    MigrationResponse,
    ColumnFill
  } from 'common/interfaces/schemaDiff'
  import Virtual from './Virtual.svelte'
  let { session, schema }: { session: Session; schema: string } = $props()
  let sides = $state(
    untrack(() => [
      { id: session.id, name: schema || session.schemas[0]?.name || '' },
      { id: '', name: '' }
    ])
  )
  const source = $derived(databases.session(sides[0].id)),
    target = $derived(databases.session(sides[1].id))
  const valid = $derived(
    source?.state === 'open' &&
      target?.state === 'open' &&
      sides.every((s) => s.name) &&
      areComparable(source.client, target.client) &&
      (source !== target || sides[0].name !== sides[1].name)
  )
  let snapshots = $state.raw<SnapshotPair>(),
    settings = $state({ ...DEFAULT_DIFF_OPTIONS }),
    renames = $state<DiffRename[]>([])
  let selected = $state.raw(new Set<string>()),
    fills = $state<Record<string, ColumnFill>>({}),
    checks = $state.raw<DataChecks>(),
    search = $state(''),
    active = $state(''),
    busy = $state(''),
    error = $state(''),
    advanced = $state(false)
  const diff = $derived(
    snapshots && compareSchemas(snapshots.source, snapshots.target, settings, renames)
  )
  const items = $derived(diff ? migrationItems(diff) : [])
  const proposals = $derived(diff ? proposeRenames(diff) : [])
  const visible = $derived(
    items.filter((i) =>
      [i.object.name, i.change?.name, i.object.type, (i.change ?? i.object).status]
        .join(' ')
        .toLowerCase()
        .includes(search.toLowerCase())
    )
  )
  const current = $derived(visible.find((i) => i.key === active) ?? visible[0])
  const migration = $derived(target?.can.schemaMigration && !databases.profile(target.id)?.readonly)
  const keys = Object.keys(DEFAULT_DIFF_OPTIONS) as (keyof DiffOptions)[]
  function reset(clear = true) {
    if (clear) {
      snapshots = undefined
      renames = []
    }
    checks = undefined
    fills = {}
    active = ''
    error = ''
    selected = defaultSelection(items)
  }
  async function connect(index: number) {
    reset()
    const side = sides[index],
      s = databases.session(side.id)
    side.name = ''
    if (!s) return
    try {
      await s.connect()
      if (s.id === side.id) side.name = s.schemas[0]?.name ?? ''
    } catch (e) {
      error = message(e)
    }
  }
  async function run(channel: 'compare-schemas' | 'check-rows' | 'write-migration') {
    if (!source || !target) return
    busy = task()
    error = ''
    const args = { taskId: busy, targetUid: target.id }
    try {
      if (channel === 'compare-schemas') {
        reset()
        const result = await source.ask<SnapshotPair | { cancelled: true }>(channel, {
          ...args,
          schema: sides[0].name,
          targetSchema: sides[1].name
        })
        if (!('cancelled' in result)) {
          snapshots = result
          reset(false)
        }
      } else if (channel === 'check-rows') {
        const r = await source.ask(channel, { ...args, snapshots, options: settings, renames })
        if (!r.cancelled) checks = r.checks
      } else {
        const label = (i: number) => databases.profile(sides[i].id)?.name + '.' + sides[i].name
        const result = await source.ask<MigrationResponse>(channel, {
          ...args,
          snapshots,
          options: settings,
          labels: { source: label(0), target: label(1) },
          choices: { renames, selected: [...selected], fills }
        })
        if ('changed' in result)
          error = 'The destination changed. Compare again. ' + result.changed.join(', ')
        if ('script' in result) {
          const tab = databases.newQuery(target.id, result.script, 'Migration')
          if (tab) tab.schema = sides[1].name
        }
      }
    } catch (e) {
      error = message(e)
    } finally {
      busy = ''
    }
  }
</script>

<fieldset disabled={!!busy} class="flex flex-wrap items-center gap-2 border-b p-3">
  {#each sides as side, i}
    {const s = $derived(databases.session(side.id))}
    <span class="text-xs text-muted-foreground">{i ? 'Target' : 'Source'}</span>
    <Select
      class="w-40"
      aria-label={i ? 'Target connection' : 'Source connection'}
      options={databases.profiles
        .filter((p) => databases.session(p.id)?.can.schemaCompare)
        .map((p) => ({ label: p.name, value: p.id }))}
      bind:value={side.id}
      onChange={() => connect(i)}
    />
    {#if s?.can.schemas}<Select
        class="w-32"
        aria-label={i ? 'Target schema' : 'Source schema'}
        options={options(s.schemas.map((r) => r.name))}
        bind:value={side.name}
        onChange={() => reset()}
      />{/if}
  {/each}
  <Button size="sm" variant="ghost" onclick={() => (advanced = !advanced)}>Options</Button>
  <Button class="ml-auto" size="sm" disabled={!valid} onclick={() => run('compare-schemas')}
    >Compare</Button
  >
  {#if advanced}<div transition:slide class="flex w-full flex-wrap gap-3 text-xs">
      {#each keys as key}<label
          ><input type="checkbox" bind:checked={settings[key]} onchange={() => reset(false)} />
          {words(key)}</label
        >{/each}
    </div>{/if}
</fieldset>
{#if busy}<div class="flex items-center gap-2 p-3">
    <Spinner /> Reading schemas and rows<Button
      variant="ghost"
      onclick={() => source?.ask('cancel-compare-schemas', busy)}>Stop</Button
    >
  </div>{/if}
{#if error}<p transition:fade class="p-3 text-destructive">{error}</p>{/if}
{#if diff}
  {#each [...diff.source.notices, ...diff.target.notices] as notice}<p
      class="px-3 text-xs text-waiting"
    >
      {words(notice.code)} · {notice.names.join(', ')}
    </p>{/each}
  <div class="flex flex-wrap items-center gap-2 border-b p-2">
    <Input class="max-w-44" bind:value={search} placeholder="Find a difference" />
    <span class="text-xs text-muted-foreground">{selected.size} of {items.length} selected</span>
    {#if items.length}<Button
        class="ml-auto"
        size="sm"
        variant="outline"
        disabled={!!busy}
        onclick={() => run('check-rows')}>{checks ? 'Recheck rows' : 'Check rows'}</Button
      >
      {#if migration}<Button
          size="sm"
          disabled={!!busy || !selected.size}
          onclick={() => run('write-migration')}>Open migration in query</Button
        >{/if}{/if}
  </div>
  {#if proposals.length || renames.length}<details class="max-h-44 overflow-auto border-b p-2">
      <summary class="cursor-pointer">Renames · {renames.length} applied</summary>
      {#each renames as r, i}<div>
          {r.from} → {r.to}
          <Button
            size="xs"
            variant="ghost"
            onclick={() => {
              renames.splice(i, 1)
              reset(false)
            }}>Undo</Button
          >
        </div>{/each}
      {#each proposals as p}<div class="mt-1 flex items-center gap-2">
          <Select
            aria-label="Previous name"
            options={options(p.from)}
            onChange={(v) => {
              renames.push({ ...p, from: String(v) })
              reset(false)
            }}
          /> → {p.table ? p.table + '.' : ''}{p.to}
        </div>{/each}
    </details>{/if}
  {#if !current}<p class="m-auto text-muted-foreground">
      {items.length ? 'No matching changes.' : 'The schemas match with these options.'}
    </p>
  {:else}
    <div class="grid min-h-0 grow grid-cols-[minmax(280px,43%)_1fr]">
      <div class="flex min-h-0 flex-col border-r p-2">
        <Virtual rows={visible} size={52} height={2000}>
          {#snippet children(i)}
            {const part = $derived(i.change ?? i.object)}
            <div
              class="flex h-12 items-center gap-2 rounded-md px-2 hover:bg-accent {current === i
                ? 'bg-selected'
                : ''}"
            >
              {#if migration}<input
                  aria-label={'Include ' + part.name}
                  type="checkbox"
                  checked={selected.has(i.key)}
                  disabled={!!busy || !!i.obstacle || i.isFixed}
                  onchange={(e) =>
                    (selected = setSelected(
                      items,
                      selected,
                      [i.key],
                      e.currentTarget.checked
                    ).selected)}
                />{/if}
              <button class="min-w-0 grow text-left" onclick={() => (active = i.key)}
                ><div class="truncate">
                  {words(part.status)}
                  {i.object.name}{i.change ? ' · ' + i.change.name : ''}
                </div>
                <div class="text-xs {part.risk === 'safe' ? 'text-muted-foreground' : 'text-waiting'}">
                  {i.change?.kind ?? i.object.type} · {words(part.risk)}
                  {checks?.[i.key]?.map((c) => c.rows ?? '?').join(', ') ?? ''}
                </div></button
              >
            </div>
          {/snippet}</Virtual
        >
      </div>
      {const part = $derived(current.change ?? current.object)}
      <div class="overflow-auto p-4">
        <h3 class="mb-2 font-medium">{words(part.status)} {part.name}</h3>
        {#if current.obstacle}<p class="text-waiting">{words(current.obstacle)}</p>{/if}
        {#each part.reasons as reason}<div class="text-waiting">
            {words(reason)}
            {#if checks}· {checks[current.key]?.find((c) => c.reason === reason)?.rows ?? 'Unknown'} rows{/if}
          </div>{/each}
        {#if current.needsFill}<Input
            placeholder="Value for existing rows"
            value={(fills[current.key] as { value?: string })?.value ?? ''}
            oninput={(e) => {
              if (e.currentTarget.value) fills[current!.key] = { value: e.currentTarget.value }
              else delete fills[current!.key]
            }}
          />{/if}
        {#if part.properties.length}
          <div class="mt-4 grid grid-cols-3 gap-2 border-b pb-2 text-xs text-muted-foreground">
            <span>Property</span><span>Current target</span><span>Source</span>
          </div>
          {#each part.properties as property}
            <div class="grid grid-cols-3 gap-2 border-b py-2 text-xs break-all">
              <span>{words(property.name)}</span><code>{property.target ?? 'Absent'}</code>
              <code>{property.source ?? 'Absent'}</code>
            </div>
          {/each}
        {/if}
        {#each ['target', 'source'] as key}
          {const value = $derived(key === 'target' ? part.target : part.source)}
          <p class="mt-4 mb-1 text-xs text-muted-foreground">
            {key === 'target' ? 'Current target' : 'Source'}
          </p>
          {#if !value}
            <p class="text-muted-foreground">Absent</p>
          {:else if 'definition' in value}
            <pre class="rounded-md bg-well p-3 text-xs break-all whitespace-pre-wrap">{value.definition}</pre>
          {:else}
            {#if 'indexes' in value}
              <Virtual rows={value.columns} height={240}>
                {#snippet children(column)}
                  <div class="flex h-full items-center gap-2 border-b font-mono text-xs">
                    <span class="grow truncate">{column.name}</span>
                    <span class="text-muted-foreground">{column.type}</span>
                    {#if !column.nullable}<span>NOT NULL</span>{/if}
                  </div>
                {/snippet}
              </Virtual>
            {/if}
            <details class="mt-2 text-xs text-muted-foreground">
              <summary class="cursor-pointer">All properties</summary>
              <pre class="mt-2 rounded-md bg-well p-3 break-all whitespace-pre-wrap">{print(value)}</pre>
            </details>
          {/if}
        {/each}
      </div>
    </div>{/if}
{:else if !busy}<p class="m-auto text-muted-foreground">
    {source && target && !areComparable(source.client, target.client)
      ? 'Choose compatible engines.'
      : 'Choose two schemas. The migration will update the target.'}
  </p>{/if}
