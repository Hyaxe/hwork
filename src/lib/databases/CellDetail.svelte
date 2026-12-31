<script lang="ts">
  import { parseEnumValues } from 'common/libs/enumValues'
  import { chooseFile } from './engine'
  import { app } from '$lib/app/app.svelte'
  import { show } from './sql'
  import { Select } from '$lib/ui'
  import Copy from '@lucide/svelte/icons/copy'
  import { untrack } from 'svelte'
  import { Button, Kbd, Textarea, Tip } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { databases } from './state.svelte'
  import { json, parseValue } from './sql'
  import type { GridColumn, Scalar } from './types'

  let {
    connection,
    column,
    value,
    editable,
    onsave
  }: {
    connection: string
    column: GridColumn
    value: Scalar | undefined
    editable: boolean
    onsave: (value: Scalar) => void
  } = $props()

  const raw = $derived(value === null || value === undefined ? '' : show(value))
  const pretty = $derived(raw)
  const enums = $derived(parseEnumValues(column.enumValues))
  type Foreign = { foreign_column: Scalar; foreign_description?: Scalar }
  let choices = $state.raw<Foreign[]>([]),
    search = $state(''),
    loading = $state(false),
    failure = $state('')
  let image = $state('')
  $effect(() => {
    if (!(value instanceof Uint8Array)) return
    const magic = show(value.subarray(0, 8))
    const type = magic.startsWith('0x89504e47')
      ? 'image/png'
      : magic.startsWith('0xffd8')
        ? 'image/jpeg'
        : magic.startsWith('0x474946')
          ? 'image/gif'
          : magic.startsWith('0x52494646')
            ? 'image/webp'
            : ''
    if (!type) return
    const url = URL.createObjectURL(new Blob([new Uint8Array(value)], { type }))
    image = url
    return () => URL.revokeObjectURL(url)
  })
  function download() {
    if (!(value instanceof Uint8Array)) return
    const url = URL.createObjectURL(new Blob([new Uint8Array(value)]))
    const a = document.createElement('a')
    a.href = url
    a.download = column.name + '.bin'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  async function choose() {
    try {
      const path = await chooseFile({ title: 'Choose binary data' })
      if (path) onsave(path)
    } catch (e) {
      app.error(e)
    }
  }
  $effect(() => {
    const fk = column.foreign,
      session = databases.session(connection)
    if (!editable || !fk || !session) return
    loading = true
    const schema = fk.schema ?? ''
    void session
      .columns(schema, fk.table)
      .then((cols) => {
        const description = cols.find((c) => c.name !== fk.to && /char|text/i.test(c.type))?.name
        return session.ask<{ rows: Foreign[] }>('get-foreign-list', {
          schema,
          table: fk.table,
          column: fk.to,
          description
        })
      })
      .then((r) => (choices = r.rows))
      .catch((e) => (failure = String(e)))
      .finally(() => (loading = false))
  })
  const matches = $derived(
    choices.filter((c) =>
      (String(c.foreign_column) + ' ' + (c.foreign_description ?? ''))
        .toLowerCase()
        .includes(search.toLowerCase())
    )
  )
  let text = $state(untrack(() => pretty))
  const invalid = $derived(column.kind === 'json' && !!text.trim() && json(text) === undefined)
  const dirty = $derived(text !== pretty)

  function save() {
    if (invalid || !dirty) return
    onsave(parseValue(text, column.kind))
  }
</script>

<header class="flex h-9 items-center gap-2 border-b pr-1 pl-3 text-xs">
  <span class="truncate font-mono font-medium">{column.name}</span>
  <span class="truncate text-faint">{column.type.toLowerCase()}</span>
  <span class="ml-auto shrink-0 text-faint tabular"
    >{#if value === null}NULL{:else if value === undefined}database default{:else if typeof value === 'string'}{value.length.toLocaleString(
        'en'
      )} characters{/if}</span
  >
  <Tip text="Copy value">
    {#snippet children({ props })}<Button
        {...props}
        variant="ghost"
        size="icon-sm"
        aria-label="Copy value"
        onclick={() => databases.copy(raw, 'Copied value')}><Copy /></Button
      >{/snippet}
  </Tip>
</header>
{#if column.kind === 'binary' || value instanceof Uint8Array}
  <div in:fade class="space-y-2 p-3 text-xs">
    {#if image}<img
        in:fade
        src={image}
        alt="Preview of {column.name}"
        class="max-h-60 max-w-full object-contain"
      />{/if}
    <pre class="max-h-32 overflow-auto break-all whitespace-pre-wrap select-text">{raw}</pre>
    {#if value instanceof Uint8Array}<Button size="sm" variant="secondary" onclick={download}
        >Download {value.length} bytes</Button
      >{/if}
    {#if editable}<Button size="sm" onclick={choose}>Choose file</Button><Button
        size="sm"
        variant="ghost"
        onclick={() => onsave(null)}>Set to NULL</Button
      >{/if}
  </div>
{:else if editable}
  <div in:fade class="p-2">
    {#if column.foreign}
      <input
        class="h-7 w-full rounded-md bg-well px-2 text-xs"
        aria-label="Search related rows"
        placeholder="Search {column.foreign.table}"
        bind:value={search}
      />
      <div class="my-1 max-h-40 overflow-y-auto text-xs">
        {#if loading}<p in:fade>Loading rows...</p>{:else if failure}<p role="alert" in:fade>
            {failure}
          </p>
        {:else}
          {#each matches.slice(0, 100) as choice, i (i)}
            <button
              class="block h-7 w-full truncate rounded px-2 text-left hover:bg-muted"
              onclick={() => onsave(choice.foreign_column)}
              >{show(choice.foreign_column)} {choice.foreign_description ?? ''}</button
            >
          {:else}<p in:fade>No matching rows.</p>{/each}
          {#if matches.length > 100}<p in:fade>
              Showing the first 100 matches. Refine the search.
            </p>{/if}
        {/if}
      </div>
    {/if}
    {#if enums.length || column.kind === 'boolean'}
      <Select
        aria-label="Value of {column.name}"
        options={(enums.length ? enums : ['true', 'false']).map((v) => ({ label: v, value: v }))}
        bind:value={text}
      />
    {:else if column.kind === 'date' && column.type.toLowerCase() === 'date' && (!text || /^\d{4}-\d\d-\d\d$/.test(text))}
      <input
        type="date"
        aria-label="Value of {column.name}"
        bind:value={text}
        class="h-8 w-full rounded-md bg-well px-2 text-sm"
      />
    {:else}
      <Textarea
        bind:value={text}
        spellcheck={false}
        aria-label="Value of {column.name}"
        placeholder={value === null ? 'NULL' : 'Empty'}
        class="max-h-[60vh] min-h-32 resize-y bg-well font-mono font-[350] text-xs leading-5 [field-sizing:content]"
        onkeydown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            e.stopPropagation()
            save()
          }
        }}
      />
    {/if}
    {#if invalid}<p transition:slide class="px-1 pt-1.5 text-xs text-destructive">
        This is not valid JSON.
      </p>{/if}
    <div class="flex items-center gap-1.5 pt-2">
      {#if value !== null}<Button variant="ghost" size="sm" onclick={() => onsave(null)}
          >Set to NULL</Button
        >{/if}
      <span class="ml-auto"><Kbd keys="Ctrl ⏎" /></span>
      <Button variant="secondary" size="sm" disabled={!dirty || invalid} onclick={save}
        >Keep change</Button
      >
    </div>
  </div>
{:else}
  <pre
    in:fade
    class="max-h-[60vh] overflow-auto px-3 py-2.5 font-mono font-[350] text-xs leading-5 break-words whitespace-pre-wrap select-text">{#if value === null || value === undefined}<span
        in:fade
        class="text-faint italic">{value === null ? 'NULL' : 'default'}</span
      >{:else if raw === ''}<span in:fade class="text-faint italic">empty text</span
      >{:else}{pretty}{/if}</pre>
{/if}
