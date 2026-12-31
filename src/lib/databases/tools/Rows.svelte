<script lang="ts">
  import { onMount } from 'svelte'
  import { Button, Dialog, Input, Select, Spinner } from '$lib/ui'
  import { slide } from '$lib/ui/motion'
  import { chooseFile } from '../engine'
  import { message, options, task, words, type Props } from './helpers'
  import Virtual from './Virtual.svelte'
  import { fakerLocales } from 'common/libs/fakerLocales'
  import { fakerType, suggestGenerator } from 'common/libs/fakerAutofill'
  import Faker from 'common/FakerMethods'
  import { importColumnType, type ImportColumn } from 'common/libs/importTypes'
  import { isCsvFile, tableNameOf } from 'common/libs/fileDatabases'
  import type { TableField, TableForeign } from 'common/interfaces/antares'
  import type { CsvOptions, DataFilePreview } from 'common/interfaces/dataFiles'
  import type { InsertRowsParams } from 'common/interfaces/tableApis'
  let { session, schema, table, fileMode, close }: Props & { table?: string; fileMode: boolean } =
    $props()
  type Mapping = {
    field: TableField
    foreign?: TableForeign
    origin: string
    value: string
    group: string
    method: string
    params: Record<string, string>
  }
  type Column = ImportColumn & { fileColumn: string; use: boolean }
  let mappings = $state<Mapping[]>([]),
    columns = $state<Column[]>([]),
    locale = $state('en'),
    repeat = $state(10),
    name = $state(''),
    path = $state(''),
    busy = $state(false),
    error = $state(''),
    filter = $state('')
  let preview = $state.raw<DataFilePreview>(),
    generated = $state.raw<Record<string, string | null>[]>([])
  let csv = $state<CsvOptions>({ encoding: 'utf-8', decimal: '.', emptyCells: 'null' })
  const file = $derived({
    file: path,
    options: isCsvFile(path) ? csv : undefined,
    nestedAsJson: !!session.can.importTypes?.json
  })
  const headers = $derived(preview?.columns.map((c) => c.name) ?? [])
  const types = $derived(session.can.dataTypes?.flatMap((g) => g.types) ?? [])
  const enabled = $derived(columns.filter((c) => c.use))
  const required = (f: TableField) =>
    !f.generated && !f.isIdentity && !f.autoIncrement && !f.nullable && f.default == null && !f.onUpdate
  const issue = $derived(
    !table
      ? enabled.some((c) => !c.name.trim() || !c.type) ||
        new Set(enabled.map((c) => c.name.trim().toLowerCase())).size !== enabled.length
        ? 'Give each column a unique name.'
        : ''
      : mappings
          .filter(
            (m) =>
              (m.origin === 'file' && !m.value) ||
              (m.origin === 'generate' && !m.method) ||
              (m.origin === 'value' && !m.value && fakerType(m.field) !== 'string')
          )
          .map((m) => m.field.name)
          .join(', ')
  )
  async function work(fn: () => Promise<void>) {
    busy = true
    error = ''
    try {
      await fn()
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
  onMount(() => {
    if (table)
      void work(async () => {
        const fields = await session.columns(schema, table)
        const keys = session.can.foreigns
          ? await session.ask<TableForeign[]>('get-key-usage', { schema, table })
          : []
        mappings = fields.map((field) => {
          const foreign = keys.find((k) => k.field === field.name)
          const suggestion = suggestGenerator(field)
          const origin = required(field) ? 'value' : 'default'
          return {
            field,
            foreign,
            origin,
            value: '',
            group: suggestion?.group ?? '',
            method: suggestion?.method ?? '',
            params: {}
          }
        })
        if (!fileMode) fill()
      })
  })
  function fill() {
    for (const m of mappings) {
      if (
        m.field.generated ||
        m.field.autoIncrement ||
        m.field.isIdentity ||
        m.value ||
        m.origin === 'null'
      )
        continue
      if (m.foreign) m.origin = 'foreign'
      else if (m.method) m.origin = 'generate'
    }
    generated = []
  }
  function browse(refresh = false) {
    return work(async () => {
      const p = refresh
        ? path
        : await chooseFile({
            title: 'Import data',
            extensions: [...new Set(session.can.dataImport?.map((ext) => ext.split('.').at(-1)!))]
          })
      if (!p) return
      path = p
      preview = undefined
      if (!refresh) {
        name = tableNameOf(session.can, p)
        csv = { encoding: 'utf-8', decimal: '.', emptyCells: 'null' }
      }
      const params = { ...file, options: refresh ? file.options : undefined }
      const [data, lengths] = await Promise.all([
        session.ask<DataFilePreview>('preview-import-file', params),
        table
          ? ({} as Record<string, number>)
          : session.ask<Record<string, number>>('measure-import-file', params)
      ])
      preview = data
      if (data.options) csv = { ...csv, ...data.options }
      if (!table)
        columns = data.columns.map(({ name, type }) => ({
          fileColumn: name,
          name,
          use: true,
          ...importColumnType(session.can.importTypes!, type, lengths[name])
        }))
      else if (!refresh) {
        const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]/g, '')
        for (const m of mappings) {
          const match = headers.find((h) => normalize(h) === normalize(m.field.name))
          if (m.field.generated) continue
          if (match) {
            m.origin = 'file'
            m.value = match
          } else if (m.origin === 'file') {
            m.origin = required(m.field) ? 'value' : 'default'
            m.value = ''
          }
        }
      }
    })
  }
  function params() {
    const row: InsertRowsParams['row'] = Object.create(null)
    for (const m of mappings) {
      const { field, foreign, origin } = m
      if (origin === 'default') continue
      row[field.name] = {
        group:
          origin === 'generate'
            ? m.group
            : origin === 'file' || origin === 'foreign'
              ? origin
              : 'manual',
        method: origin === 'generate' ? m.method : origin === 'foreign' ? 'existing' : '',
        params:
          origin === 'file'
            ? { column: m.value }
            : origin === 'foreign'
              ? {
                  refTable: foreign?.refTable,
                  refSchema: foreign?.refSchema,
                  refField: foreign?.refField
                }
              : m.params,
        value: origin === 'value' ? m.value : null,
        length: Number(field.charLength) || 0,
        isText: true
      }
    }
    return {
      schema,
      table,
      locale,
      row,
      fields: Object.fromEntries(mappings.map(({ field }) => [field.name, field.type]))
    }
  }
  function submit(sample = false) {
    return work(async () => {
      if (sample) {
        generated = await session.ask('generate-table-fake-rows', params())
        return
      }
      const result = await session.ask(
        !table ? 'create-table-from-import' : fileMode ? 'import-table-file' : 'insert-table-fake-rows',
        !table
          ? {
              schema,
              table: name.trim(),
              file,
              locale,
              taskId: task(),
              columns: enabled.map(({ use, ...c }) => ({ ...c, name: c.name.trim() }))
            }
          : { ...params(), ...(fileMode ? { file, taskId: task() } : { repeat }) }
      )
      if (!result?.cancelled) {
        await session.read([schema])
        close()
      }
    })
  }
  const disabled = $derived(
    busy ||
      !!issue ||
      (!table ? !enabled.length || !name.trim() : !mappings.some((m) => m.origin !== 'default')) ||
      (fileMode ? !preview : !Number.isInteger(repeat) || repeat < 1 || repeat > 1000)
  )
  const matches = (s: string) => s.toLowerCase().includes(filter.toLowerCase())
  const sample = $derived(preview?.rows.slice(0, 5) ?? generated.map((row) => Object.values(row)))
</script>

<Dialog
  title={fileMode ? (table ? 'Import rows' : 'Create table from file') : 'Insert rows'}
  description={[schema, table].filter(Boolean).join('.')}
  {close}
  class="w-[min(820px,94vw)]"
>
  <div class="grid min-w-0 grid-cols-1 gap-3 text-sm">
    {#if fileMode}
      <div class="flex items-center gap-2">
        <Button variant="outline" disabled={busy} onclick={() => browse()}>Browse</Button><span
          class="min-w-0 truncate font-mono text-xs"
          title={path}>{path || session.can.dataImport?.slice(0, 8).join(', ')}</span
        >
      </div>
      {#if isCsvFile(path)}
        <details>
          <summary class="cursor-pointer text-muted-foreground">CSV options</summary>
          <div class="mt-2 flex gap-2">
            <Select
              aria-label="Encoding"
              options={options(['utf-8', 'utf-16', 'latin-1', 'windows-1252'])}
              bind:value={csv.encoding}
              onChange={() => browse(true)}
              disabled={busy}
            />
            <Select
              aria-label="Decimal"
              options={[
                { label: 'Decimal point', value: '.' },
                { label: 'Decimal comma', value: ',' }
              ]}
              bind:value={csv.decimal}
              onChange={() => browse(true)}
              disabled={busy}
            />
            <Select
              aria-label="Empty cells"
              options={[
                { label: 'Empty as NULL', value: 'null' },
                { label: 'Empty as text', value: 'text' }
              ]}
              bind:value={csv.emptyCells}
              onChange={() => browse(true)}
              disabled={busy}
            />
          </div>
        </details>
      {/if}
      {#if !table && preview}<label class="flex items-center gap-3"
          >Table<Input class="max-w-80" bind:value={name} /></label
        >{/if}
    {/if}
    {#if table && (!fileMode || preview)}
      <div class="flex items-center gap-2">
        <Input class="max-w-44" placeholder="Find column" bind:value={filter} />
        {#if !fileMode}<Button variant="outline" onclick={fill}>Autofill</Button><label
            class="ml-auto flex items-center gap-2"
            >Rows<Input type="number" class="w-20" min="1" max="1000" bind:value={repeat} /></label
          >{/if}
        <Select aria-label="Locale" class="max-w-60" options={fakerLocales} bind:value={locale} />
      </div>
      <Virtual rows={mappings.filter((m) => matches(m.field.name))} size={40}>
        {#snippet children(m)}
          {const f = $derived(m.field)}
          {const type = $derived(fakerType(f))}
          {const groups = $derived(Faker.getGroupsByType(type))}
          {const methods = $derived(Faker.getMethods({ type, group: m.group }))}
          <div class="flex items-center gap-2">
            <div class="w-44 shrink-0 truncate" title={f.name}>
              {f.name} <span class="text-xs text-muted-foreground">{f.type}</span>
            </div>
            <Select
              aria-label={'Source for ' + f.name}
              class="w-32 shrink-0"
              bind:value={m.origin}
              options={[
                ...(!required(f) ? ['default'] : []),
                ...(f.generated
                  ? []
                  : [
                      ...(f.nullable ? ['null'] : []),
                      'value',
                      ...(groups.length ? ['generate'] : []),
                      ...(m.foreign ? ['foreign'] : []),
                      ...(preview ? ['file'] : [])
                    ])
              ].map((value) => ({
                value,
                label: value === 'value' ? 'Fixed value' : value === 'null' ? 'NULL' : words(value)
              }))}
              onChange={() => {
                m.value = ''
                generated = []
              }}
            />
            {#if m.origin === 'file'}<Select
                class="grow"
                aria-label="File column"
                options={options(headers)}
                bind:value={m.value}
              />
            {:else if m.origin === 'value'}<Input
                aria-label={'Value for ' + f.name}
                bind:value={m.value}
              />
            {:else if m.origin === 'generate'}
              <Select
                class="w-32"
                aria-label="Faker group"
                options={options(groups.map((g) => g.name))}
                bind:value={m.group}
                onChange={() => {
                  m.method = ''
                  m.params = {}
                }}
              />
              <Select
                class="grow"
                aria-label="Method"
                options={options(methods.map((x) => x.name))}
                bind:value={m.method}
                onChange={() => (m.params = {})}
              />
              {#each methods.find((x) => x.name === m.method)?.params ?? [] as key}<Input
                  class="w-20"
                  placeholder={key}
                  aria-label={key}
                  bind:value={m.params[key]}
                />{/each}
            {:else}<span class="truncate text-xs text-muted-foreground"
                >{m.origin === 'foreign'
                  ? m.foreign?.refTable
                  : m.origin === 'null'
                    ? 'NULL'
                    : (f.default ?? 'Database default')}</span
              >{/if}
          </div>
        {/snippet}</Virtual
      >
    {:else if preview}
      <div class="grid grid-cols-[1fr_1fr_1fr_72px_72px] gap-2 text-xs text-muted-foreground">
        <span>File column</span><span>New column</span><span>Type</span><span>Length</span><span
          >Scale</span
        >
      </div>
      <Virtual rows={columns} size={40}>
        {#snippet children(c)}
          {const type = $derived(types.find((t) => t.name === c.type))}
          <div class="grid grid-cols-[1fr_1fr_1fr_72px_72px] items-center gap-2">
            <label class="truncate"><input type="checkbox" bind:checked={c.use} /> {c.fileColumn}</label
            >
            <Input aria-label="Column name" bind:value={c.name} />
            <Select
              aria-label="Column type"
              options={options([...new Set([c.type, ...types.map((t) => t.name)])])}
              bind:value={c.type}
              onChange={() => {
                c.length = undefined
                c.scale = undefined
              }}
            />
            {#if type?.length || c.length != null}<Input
                type="number"
                min="1"
                aria-label="Length"
                bind:value={c.length}
              />{/if}
            {#if type?.scale || c.scale != null}<Input
                type="number"
                min="0"
                aria-label="Scale"
                bind:value={c.scale}
              />{/if}
          </div>{/snippet}</Virtual
      >
    {/if}
    {#if sample.length}<div
        transition:slide
        class="max-h-44 min-w-0 overflow-auto rounded-md bg-well p-2"
      >
        <table class="w-full text-left font-mono text-xs">
          <thead
            ><tr
              >{#each preview ? headers : Object.keys(generated[0]) as h}<th class="px-2 py-1">{h}</th
                >{/each}</tr
            ></thead
          ><tbody
            >{#each sample as row}<tr
                >{#each row as cell}<td class="max-w-56 truncate px-2 py-1 text-muted-foreground"
                    >{cell ?? 'NULL'}</td
                  >{/each}</tr
              >{/each}</tbody
          >
        </table>
      </div>{/if}
    {#if error}<p class="text-destructive">{error}</p>{:else if issue}<p class="text-waiting">
        {table ? 'Choose values for ' + issue : issue}
      </p>{/if}
  </div>
  {#snippet footer()}{#if !fileMode}<Button
        class="mr-auto"
        variant="outline"
        {disabled}
        onclick={() => submit(true)}>Preview rows</Button
      >{/if}<Button variant="ghost" onclick={close}>{busy ? 'Hide' : 'Cancel'}</Button><Button
      {disabled}
      onclick={() => submit()}
      >{#if busy}<Spinner />{/if}{!table
        ? 'Create and import'
        : fileMode
          ? 'Import rows'
          : 'Insert rows'}</Button
    >{/snippet}
</Dialog>
