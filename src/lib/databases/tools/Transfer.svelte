<script lang="ts">
  import { untrack } from 'svelte'
  import { Button, Dialog, Input, Select, Spinner } from '$lib/ui'
  import { slide } from '$lib/ui/motion'
  import { databases } from '../state.svelte'
  import { chooseFile } from '../engine'
  import { clientOf, sessions } from '../sessions.svelte'
  import { options, words, message, task, type Props } from './helpers'
  import Virtual from './Virtual.svelte'
  import Conversion from './Conversion.svelte'
  import customizations from 'common/customizations'
  import { clientNames } from 'common/libs/clientNames'
  import { needsCompatibility } from 'common/libs/copyCompatibility'
  import type { ClientCode } from 'common/interfaces/antares'
  import type { TableParams } from 'common/interfaces/exporter'
  import type { ConversionChoices, ConversionPreview } from 'common/interfaces/conversion'
  import { conflictKey, type CopyConflict, type CopySchemaResponse } from 'common/interfaces/copy'
  let { session, schema, copy, tables, close }: Props & { copy: boolean; tables?: string[] } = $props()
  const source = untrack(() => session),
    can = source.can
  const rows = $state<TableParams[]>(
    (source.schema(untrack(() => schema))?.tables ?? [])
      .filter((t) => t.type === 'table')
      .map((t) => {
        const chosen = untrack(() => !tables?.length || tables.includes(t.name))
        return {
          table: t.name,
          includeStructure: chosen,
          includeContent: chosen,
          includeDropStatement: false
        }
      })
  )
  const kinds = (['views', 'functions', 'routines', 'triggers', 'schedulers'] as const).filter(
    (k) => can[k]
  )
  let includes = $state<Record<string, boolean>>(
    Object.fromEntries(kinds.map((k) => [k, untrack(() => !tables?.length)]))
  )
  let format = $state('sql'),
    divider = $state('rows'),
    batch = $state(250),
    compatibility = $state(false),
    includeSchema = $state(!!can.exportTargetSchema),
    search = $state('')
  let destination = $state(''),
    client = $state<ClientCode>(source.client),
    targetSchema = $state(untrack(() => schema)),
    newSchema = $state(''),
    path = $state(''),
    error = $state(''),
    busy = $state(false),
    overwrite = $state(false),
    checking = $state('')
  let conflicts = $state.raw<CopyConflict[]>([]),
    preview = $state.raw<ConversionPreview>(),
    choices = $state<ConversionChoices>({}),
    blocked = $state(false)
  const engines = [...clientNames].filter(
    ([c]) => source.client === c || can.copyTo?.includes(c) || customizations[c]?.conversion
  )
  const destinations = $derived([
    ...databases.profiles
      .filter(
        (p) =>
          !p.readonly &&
          (p.id !== session.id || can.schemas) &&
          engines.some(([c]) => c === clientOf(p.engine))
      )
      .map((p) => ({ label: p.name + ' · ' + databases.label(p), value: p.id })),
    ...engines
      .filter(([c]) => customizations[c].newDatabaseFile)
      .map(([c, n]) => ({ label: 'New ' + n + ' file', value: 'file:' + c }))
  ])
  const newFile = $derived(copy && destination.startsWith('file:'))
  const target = $derived(copy && !newFile ? databases.session(destination) : undefined)
  const converted = $derived(client !== source.client && !can.copyTo?.includes(client))
  const targetCan = $derived(client === source.client ? can : customizations[client])
  const schemaName = $derived(
    targetCan.exportTargetSchema || (converted && targetCan.exportSchemaCreation && includeSchema)
  )
  const requiredCompatibility = $derived(
    !converted &&
      needsCompatibility(
        { client: source.client, version: source.version ?? undefined },
        { client, version: target?.version ?? undefined }
      )
  )
  const selected = $derived(
    rows.filter(
      (r) => r.includeStructure || r.includeContent || (!copy && !converted && r.includeDropStatement)
    )
  )
  const filtered = $derived(rows.filter((r) => r.table.toLowerCase().includes(search.toLowerCase())))
  const actual = $derived(targetSchema === '\0new' ? newSchema.trim() : targetSchema)
  const valid = $derived(
    (selected.length || (!converted && Object.values(includes).some(Boolean))) &&
      (!copy ||
        newFile ||
        (target?.state === 'open' &&
          actual &&
          !(targetSchema === '\0new' && target.schema(actual)) &&
          !(target === session && actual === schema))) &&
      (copy || (batch > 0 && Number.isInteger(batch)))
  )
  const flags = $derived([
    ...(['includeStructure', 'includeContent'] as const),
    ...(!copy && !converted ? ['includeDropStatement' as const] : [])
  ])
  async function change() {
    path = ''
    targetSchema = ''
    error = ''
    compatibility = false
    if (newFile) {
      client = destination.slice(5) as ClientCode
      return
    }
    const s = target
    if (!s) return
    busy = true
    try {
      await s.connect()
      client = s.client
      targetSchema =
        s.schemas.find((r) => r.name === schema && s !== source)?.name ??
        s.schemas.find((r) => s !== source || r.name !== schema)?.name ??
        '\0new'
      compatibility = needsCompatibility(
        { client: source.client, version: source.version ?? undefined },
        { client: s.client, version: s.version ?? undefined }
      )
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
  function back() {
    preview = undefined
    choices = {}
    conflicts = []
    overwrite = false
    error = ''
    blocked = false
  }
  async function run() {
    busy = true
    error = ''
    try {
      const data = selected.map(({ table, includeContent, includeStructure }) => ({
        table,
        includeContent,
        includeStructure
      }))
      const base = { schema, taskId: task() }
      const to = {
        targetUid: target?.id ?? task(),
        targetSchema: actual,
        isNewSchema: targetSchema === '\0new'
      }
      if (converted && !preview) {
        checking = base.taskId
        const p = await session.ask<ConversionPreview | { cancelled: true }>('preview-copy', {
          ...base,
          tables: data,
          ...(target ? to : { targetClient: client })
        })
        if (!('cancelled' in p)) preview = p
        return
      }
      if ((newFile || !copy) && !overwrite && !conflicts.length) {
        const extensions = newFile
          ? customizations[client].newDatabaseFile
          : [format.split('.').at(-1)!]
        const picked = await chooseFile({
          title: copy ? 'New database file' : 'Export SQL',
          save: true,
          extensions,
          name: schema + '-copy.' + (newFile ? extensions?.[0] : format)
        })
        if (!picked) return
        path = picked
      }
      const common = {
        ...base,
        includes: converted ? {} : includes,
        compatibility: !converted && (compatibility || requiredCompatibility)
      }
      const conversion = preview ? { facts: preview.facts, choices } : undefined
      if (copy) {
        const result = await session.ask<CopySchemaResponse>('copy-schema', {
          ...common,
          ...to,
          tables: data,
          ...conversion,
          newFile: newFile ? { client, databasePath: path } : undefined,
          replace: conflicts.map(conflictKey)
        })
        if (result?.conflicts?.length) {
          conflicts = result.conflicts
          return
        }
        if (result?.cancelled) return
        if (target) await target.read([actual])
      } else {
        const result = await session.ask('export', {
          ...common,
          type: session.client,
          tables: selected.map((r) => ({
            ...r,
            includeDropStatement: !converted && r.includeDropStatement
          })),
          outputFile: path,
          outputFormat: format,
          sqlInsertAfter: batch,
          sqlInsertDivider: divider,
          includeSchema: !!targetCan.exportSchemaCreation && includeSchema,
          targetSchema: schemaName ? actual.trim() || undefined : undefined,
          overwrite,
          convertTo: conversion ? { client, ...conversion } : undefined
        })
        if (result?.cancelled) {
          overwrite = !overwrite && !sessions.tasks.some((t) => t.id === base.taskId)
          return
        }
      }
      close()
    } catch (e) {
      error = message(e)
      overwrite = false
      conflicts = []
    } finally {
      busy = false
      checking = ''
    }
  }
</script>

<Dialog
  title={copy ? 'Copy schema' : 'Export SQL'}
  description={databases.profile(session.id)?.name + ' · ' + schema}
  {close}
  class="w-[min(720px,94vw)]"
>
  <fieldset disabled={busy} class="grid min-w-0 gap-3 text-sm">
    {#if overwrite || conflicts.length}
      <div transition:slide>
        <p class="text-waiting">
          {overwrite ? 'Replace this file?' : 'Replace these objects and their data?'}
        </p>
        <p class="mt-2 break-all font-mono">
          {overwrite ? path : conflicts.map(conflictKey).join(', ')}
        </p>
      </div>
    {:else if preview}<Conversion {preview} bind:choices bind:blocked />
    {:else}
      <div class="flex items-center gap-2">
        {#if copy}
          <span>To</span><Select
            class="grow"
            aria-label="Destination connection"
            options={destinations}
            bind:value={destination}
            onChange={change}
          />
          {#if target?.can.schemas}<Select
              class="max-w-48"
              aria-label="Destination schema"
              bind:value={targetSchema}
              options={[
                ...options(
                  target.schemas
                    .filter((r) => target !== session || r.name !== schema)
                    .map((r) => r.name)
                ),
                { value: '\0new', label: 'New schema' }
              ]}
            />
            {#if targetSchema === '\0new'}<Input
                class="max-w-40"
                placeholder="Schema name"
                bind:value={newSchema}
              />{/if}{/if}
        {:else}
          <span>SQL for</span><Select
            class="grow"
            aria-label="Engine"
            bind:value={client}
            options={engines.map(([value, label]) => ({ value, label }))}
          />
          <Select
            aria-label="Compression"
            bind:value={format}
            options={[
              { value: 'sql', label: 'Uncompressed' },
              { value: 'sql.gz', label: 'Gzip' },
              { value: 'sql.zip', label: 'ZIP' }
            ]}
          />
        {/if}
      </div>
      <Input placeholder="Find table" bind:value={search} />
      <div>
        <div class="flex h-8 items-center border-b text-xs text-muted-foreground">
          <span class="grow">{selected.length} of {rows.length} tables</span>
          {#each flags as key}<label class="flex w-28 items-center gap-1"
              ><input
                type="checkbox"
                checked={!!filtered.length && filtered.every((r) => r[key])}
                onchange={(e) => filtered.forEach((r) => (r[key] = e.currentTarget.checked))}
              />{key === 'includeContent'
                ? 'Content'
                : key === 'includeStructure'
                  ? 'Structure'
                  : 'Drop first'}</label
            >{/each}
        </div>
        <Virtual rows={filtered} height={260}
          >{#snippet children(row)}
            <div class="flex h-full items-center hover:bg-accent">
              <span class="grow truncate" title={row.table}>{row.table}</span>{#each flags as key}<label
                  class="flex h-full w-28 items-center"
                  ><input
                    aria-label={row.table + ' ' + words(key)}
                    type="checkbox"
                    bind:checked={row[key]}
                  /></label
                >{/each}
            </div>
          {/snippet}</Virtual
        >
        {#if !filtered.length}<p class="py-3 text-muted-foreground">No matching tables.</p>{/if}
      </div>
      {#if !converted}<div class="flex flex-wrap gap-3">
          {#each kinds as k}<label
              ><input type="checkbox" bind:checked={includes[k]} /> {words(k)}</label
            >{/each}
        </div>{/if}
      {#if !copy || (can.exportCompatibility && !converted)}<details>
          <summary class="cursor-pointer text-muted-foreground">Advanced options</summary>
          <div class="mt-2 grid gap-2">
            {#if !copy}{#if targetCan.exportByChunks}<div class="flex items-center gap-2">
                  <Input type="number" class="w-28" min="1" bind:value={batch} /><Select
                    aria-label="Batch unit"
                    options={options(['rows', 'bytes'])}
                    bind:value={divider}
                  /> per insert
                </div>{/if}
              {#if targetCan.exportSchemaCreation}<label
                  ><input type="checkbox" bind:checked={includeSchema} /> Create schema</label
                >{/if}
              {#if schemaName}<Input aria-label="Target schema" bind:value={targetSchema} />{/if}{/if}
            {#if !converted && can.exportCompatibility}<label
                ><input
                  type="checkbox"
                  checked={compatibility || requiredCompatibility}
                  disabled={requiredCompatibility}
                  onchange={(e) => (compatibility = e.currentTarget.checked)}
                /> Compatible with other versions</label
              >{/if}
          </div>
        </details>{/if}
    {/if}
    {#if error}<p class="text-destructive">{error}</p>{/if}
  </fieldset>
  {#snippet footer()}
    {#if checking}<Button variant="ghost" onclick={() => session.ask('cancel-preview-copy', checking)}
        >Stop preview</Button
      >
    {:else if preview || overwrite || conflicts.length}<Button
        variant="ghost"
        disabled={busy}
        onclick={back}>Back</Button
      >
    {:else}<Button variant="ghost" onclick={close}>{busy ? 'Hide' : 'Cancel'}</Button>{/if}
    <Button
      disabled={busy || !valid || blocked}
      variant={overwrite || conflicts.length ? 'destructive' : 'default'}
      onclick={run}
      >{#if busy}<Spinner />{/if}{overwrite
        ? 'Replace file'
        : conflicts.length
          ? 'Replace and copy'
          : converted && !preview
            ? 'Preview conversion'
            : copy
              ? 'Copy'
              : 'Export SQL'}</Button
    >
  {/snippet}</Dialog
>
