<script lang="ts">
  import { tick } from 'svelte'
  import { Button, Input, Select, Tip } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import Plus from '@lucide/svelte/icons/plus'
  import Copy from '@lucide/svelte/icons/copy'
  import Up from '@lucide/svelte/icons/arrow-up'
  import Down from '@lucide/svelte/icons/arrow-down'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Key from '@lucide/svelte/icons/key-round'
  import type { TableField } from 'common/interfaces/antares'
  import type { Customizations } from 'common/interfaces/customizations'
  import { column, id, move, rename, remove, options, type Design } from './table'
  import Default from './Default.svelte'
  import { defaultPreview } from './columnDefault'
  let {
    d,
    can,
    collations,
    changed,
    fresh
  }: {
    d: Design
    can: Customizations
    collations: string[]
    changed: Set<string | undefined>
    fresh: boolean
  } = $props()
  const types = $derived(
    can.dataTypes?.flatMap((g) => g.types.map((t) => ({ ...t, group: g.group }))) ?? []
  )
  const names = $derived(types.map((t) => t.name))
  const info = (f: TableField) => types.find((t) => t.name.toUpperCase() === f.type.toUpperCase())
  let scroll = $state<HTMLDivElement>(),
    height = $state(500),
    top = $state(0),
    advanced = $state(false),
    editing = $state<TableField>()
  const start = $derived(Math.max(0, Math.floor(top / 36) - 6))
  const end = $derived(start + Math.ceil(height / 36) + 12)
  async function add(source?: TableField) {
    let base = source ? source.name + '_copy' : 'column',
      name = base,
      i = 1
    while (d.fields.some((f) => f.name === name)) name = base + '_' + i++
    const f = source ? { ...source, _antares_id: id(), name } : column(d.schema, name, names[0])
    if (!source && can.collation && info(f)?.collation) f.collation = d.options.collation
    d.fields.push(f)
    await tick()
    if (scroll) {
      scroll.scrollTop = scroll.scrollHeight
      top = scroll.scrollTop
    }
    await tick()
    scroll?.querySelector<HTMLInputElement>('[data-field="' + f._antares_id + '"]')?.select()
  }
  function change(f: TableField, type: string) {
    f.type = type
    const t = info(f)
    f.numLength = f.numScale = f.charLength = f.datePrecision = f.numPrecision = undefined
    f.enumValues = ''
    if (!t?.unsigned) f.unsigned = false
    if (!t?.zerofill) f.zerofill = false
    if (!t?.collation) f.collation = undefined
    if (t?.length) {
      if (t.group === 'string') f.charLength = 20
      else if (t.group === 'time') f.datePrecision = 0
      else if (t.group === 'other') f.enumValues = "'a','b'"
      else f.numLength = 10
    }
  }
</script>

<div class="flex h-11 shrink-0 items-center gap-2 border-b px-3">
  <Button variant="secondary" size="sm" onclick={() => add()}><Plus />Add column</Button>
  <span class="text-xs text-muted-foreground"
    >{d.fields.length} {d.fields.length === 1 ? 'column' : 'columns'}</span
  >
  {#if can.comment || can.collation || can.unsigned || can.zerofill || can.tableArray}
    <Button
      class="ml-auto"
      variant={advanced ? 'secondary' : 'ghost'}
      size="sm"
      onclick={() => (advanced = !advanced)}>Advanced</Button
    >{/if}
</div>
<div
  class="min-h-0 grow overflow-auto"
  bind:this={scroll}
  bind:clientHeight={height}
  onscroll={(e) => (top = e.currentTarget.scrollTop)}
>
  {#if !d.fields.length}<div in:fade class="p-8 text-center text-sm text-muted-foreground">
      Add a column to define the table.
    </div>
  {:else}
    <table class="w-full whitespace-nowrap text-left text-xs">
      <thead class="sticky top-0 z-10 bg-card text-muted-foreground">
        <tr
          ><th></th><th>Name</th><th>Type</th><th>Length / scale</th>{#if can.nullable}<th>Nullable</th
            >{/if}<th>Default</th>
          {#if advanced}{#if can.unsigned}<th>Unsigned</th>{/if}{#if can.zerofill}<th>Zerofill</th
              >{/if}{#if can.tableArray}<th>Array</th>{/if}{#if can.collation}<th>Collation</th
              >{/if}{#if can.comment}<th>Comment</th>{/if}{/if}<th></th></tr
        >
      </thead>
      <tbody>
        <tr style:height={start * 36 + 'px'}></tr>
        {#each d.fields.slice(start, end) as f, j (f._antares_id)}
          {const i = $derived(start + j)}
          {const t = $derived(info(f))}
          {const primary = $derived(d.indexes.some(
            (x) => x.type.startsWith('PRIMARY') && x.fields.includes(f.name)
          ))}
          <tr class="group border-b hover:bg-accent focus-within:bg-accent">
            <td class={['text-center', changed.has(f._antares_id) ? 'text-waiting' : 'text-faint']}
              >{#if primary}<Key aria-label="Primary key" class="mx-auto size-3.5"/>{:else}{changed.has(f._antares_id) ? '●' : i + 1}{/if}</td
            >
            <td
              ><Input
                class="h-7 min-w-32 bg-transparent font-mono shadow-none"
                aria-label="Column name"
                data-field={f._antares_id}
                value={f.name}
                oninput={(e) => rename(d, f, e.currentTarget.value)}
              /></td
            >
            <td
              ><Select
                class="h-7 w-full min-w-28 bg-transparent font-mono text-xs shadow-none"
                aria-label="Column type"
                options={options([...names, f.type])}
                value={f.type}
                onChange={(value) => change(f, String(value))}
              /></td
            >
            <td>
              {#if t?.length}
                <div class="flex gap-1">
                  {#if t.group === 'other'}<Input
                      class="h-7 min-w-32"
                      aria-label="Enum values"
                      bind:value={f.enumValues}
                    />
                  {:else}
                    {const key = $derived(
                      t.group === 'string'
                        ? 'charLength'
                        : t.group === 'time'
                          ? 'datePrecision'
                          : 'numLength')}
                    <Input
                      class="h-7 w-20"
                      type="number"
                      min="0"
                      aria-label="Length"
                      bind:value={f[key]}
                    />
                    {#if t.scale}<Input
                        class="h-7 w-16"
                        type="number"
                        aria-label="Scale"
                        bind:value={f.numScale}
                      />{/if}
                  {/if}
                </div>
              {/if}</td
            >
            {#if can.nullable}<td class="text-center"
                >{#if !primary || can.nullablePrimary}<input
                    type="checkbox"
                    aria-label={'Nullable ' + f.name}
                    bind:checked={f.nullable}
                  />{/if}</td
              >{/if}
            <td
              ><Button
                aria-label={'Default for ' + f.name}
                variant="ghost"
                size="sm"
                class="max-w-56 font-mono text-xs"
                onclick={() => (editing = f)}
                ><span class="truncate"
                  >{defaultPreview(f, can.generatedStorages ?? []).replace(/^DEFAULT /, '') ||
                    'None'}</span
                ></Button
              ></td
            >
            {#if advanced}
              {#if can.unsigned}<td class="text-center"
                  >{#if t?.unsigned}<input
                      type="checkbox"
                      aria-label="Unsigned"
                      bind:checked={f.unsigned}
                    />{/if}</td
                >{/if}
              {#if can.zerofill}<td class="text-center"
                  >{#if t?.zerofill}<input
                      type="checkbox"
                      aria-label="Zerofill"
                      bind:checked={f.zerofill}
                    />{/if}</td
                >{/if}
              {#if can.tableArray}<td class="text-center"
                  ><input type="checkbox" aria-label="Array" bind:checked={f.isArray} /></td
                >{/if}
              {#if can.collation}<td
                  >{#if t?.collation}<Select
                      class="h-7"
                      aria-label="Collation"
                      options={options(['', ...collations])}
                      bind:value={f.collation}
                    />{/if}</td
                >{/if}
              {#if can.comment}<td
                  ><Input class="h-7 min-w-40" aria-label="Comment" bind:value={f.comment} /></td
                >{/if}
            {/if}
            <td
              ><div
                class="flex justify-end opacity-50 group-hover:opacity-100 group-focus-within:opacity-100"
              >
                {#if can.sortableFields || fresh}
                  <Tip text="Move up"
                    ><Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Move up"
                      disabled={!i}
                      onclick={() => move(d.fields, i, -1)}><Up /></Button
                    ></Tip
                  >
                  <Tip text="Move down"
                    ><Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="Move down"
                      disabled={i === d.fields.length - 1}
                      onclick={() => move(d.fields, i, 1)}><Down /></Button
                    ></Tip
                  >
                {/if}
                <Tip text="Duplicate column"
                  ><Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Duplicate column"
                    onclick={() => add(f)}><Copy /></Button
                  ></Tip
                >
                <Tip text="Delete column"
                  ><Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Delete column"
                    onclick={() => remove(d, f)}><Trash /></Button
                  ></Tip
                >
              </div></td
            ></tr
          >
        {/each}
        <tr style:height={Math.max(0, d.fields.length - end) * 36 + 'px'}></tr>
      </tbody>
    </table>
  {/if}
</div>
{#if editing}<Default
    field={editing}
    {can}
    group={info(editing)?.group ?? ''}
    close={() => (editing = undefined)}
  />{/if}

<style>
  th {
    font-weight: 500;
    height: 32px;
    padding: 0 8px;
  }
  td {
    height: 36px;
    padding: 0 4px;
  }
  td:first-child {
    min-width: 32px;
  }
</style>
