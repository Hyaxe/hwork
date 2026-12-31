<script lang="ts">
  import { Button, Input, Select } from '$lib/ui'
  import { flip, slide, fade } from '$lib/ui/motion'
  import type { Session } from '../sessions.svelte'
  import { id, options, move, type Design } from './table'
  let { d, session, page }: { d: Design; session: Session; page: string } = $props()
  const can = $derived(session.can),
    names = $derived(d.fields.map((f) => f.name))
  const tables = $derived(
    session
      .schema(d.schema)
      ?.tables?.filter((t) => t.type === 'table')
      .map((t) => t.name) ?? []
  )
  const actions = $derived(options(can.foreignActions))
  const primary = (type: string) => type.startsWith('PRIMARY')
  function addIndex() {
    const type = can.indexTypes?.find((t) => !primary(t)) ?? 'INDEX'
    d.indexes.push({
      _antares_id: id(),
      type,
      name: 'idx_' + (d.options.name || 'table') + '_' + (d.indexes.length + 1),
      fields: names.slice(0, 1)
    })
  }
  function addForeign() {
    const action = can.foreignActions?.[0] ?? 'NO ACTION'
    d.foreigns.push({
      _antares_id: id(),
      constraintName: 'fk_' + (d.foreigns.length + 1),
      refSchema: d.schema,
      table: d.options.name ?? '',
      field: names[0] ?? '',
      refTable: '',
      refField: '',
      onUpdate: action,
      onDelete: action
    })
  }
</script>

<div class="overflow-auto text-sm">
  {#if page === 'Indexes'}
    <Button class="m-3" size="sm" variant="secondary" onclick={addIndex}>Add index</Button>
    {#each d.indexes as index, i (index._antares_id)}
      <section transition:slide animate:flip>
        <label>Name<Input aria-label="Index name" bind:value={index.name} /></label>
        <label
          >Kind<Select
            aria-label="Index kind"
            options={options(
              can.indexTypes?.filter(
                (t) => !primary(t) || primary(index.type) || !d.indexes.some((k) => primary(k.type))
              )
            )}
            value={index.type}
            onChange={(v) => {
              index.type = String(v)
              if (primary(index.type)) {
                index.name = 'PRIMARY'
                delete index.where
              }
            }}
          /></label
        >
        {#if can.partialIndexes && !primary(index.type)}<label class="grow"
            >Where<Input placeholder="Optional predicate" bind:value={index.where} /></label
          >{/if}
        <Button class="ml-auto" size="sm" variant="ghost" onclick={() => d.indexes.splice(i, 1)}
          >Delete index</Button
        >
        <div class="flex w-full flex-wrap items-center gap-2">
          {#each index.fields as name, j}
            <Select
              aria-label="Indexed column"
              value={name}
              options={options(names.filter((n) => n === name || !index.fields.includes(n)))}
              onChange={(v) => (index.fields[j] = String(v))}
            />
            {#if j}<Button size="sm" variant="ghost" onclick={() => move(index.fields, j, -1)}
                >Move left</Button
              >{/if}
            <Button size="sm" variant="ghost" onclick={() => index.fields.splice(j, 1)}>Remove</Button>
          {/each}
          {#if names.some((n) => !index.fields.includes(n))}<Button
              variant="secondary"
              size="sm"
              onclick={() => index.fields.push(names.find((n) => !index.fields.includes(n))!)}
              >Add column</Button
            >{/if}
        </div>
      </section>
    {:else}<p in:fade>No indexes</p>{/each}
  {:else if page === 'Foreign keys'}
    <Button class="m-3" size="sm" variant="secondary" onclick={addForeign}>Add foreign key</Button>
    {#each d.foreigns as key, i (key._antares_id)}
      <section transition:slide animate:flip>
        <label>Constraint<Input bind:value={key.constraintName} /></label>
        <label>Column<Select options={options(names)} bind:value={key.field} /></label>
        <label
          >References<Select
            aria-label="Referenced table"
            options={options([...tables, ...(d.options.name ? [d.options.name] : []), key.refTable])}
            value={key.refTable}
            onChange={(v) => {
              key.refTable = String(v)
              key.refField = ''
            }}
          /></label
        >
        {#if key.refTable}
          {#await key.refTable === d.options.name ? Promise.resolve(d.fields) : session.columns(key.refSchema, key.refTable)}
            <span>Loading columns...</span>
          {:then fields}<label
              >Referenced column<Select
                options={options(fields.map((f) => f.name))}
                bind:value={key.refField}
              /></label
            >
          {:catch e}<span class="text-destructive">{String(e)}</span>{/await}
        {/if}
        <label>On update<Select options={actions} bind:value={key.onUpdate} /></label>
        <label>On delete<Select options={actions} bind:value={key.onDelete} /></label>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => d.foreigns.push({ ...key, _antares_id: id(), field: '', refField: '' })}
          >Add pair</Button
        >
        <Button class="ml-auto" size="sm" variant="ghost" onclick={() => d.foreigns.splice(i, 1)}
          >Delete pair</Button
        >
      </section>
    {:else}<p in:fade>No foreign keys</p>{/each}
  {:else}
    <Button
      class="m-3"
      size="sm"
      variant="secondary"
      onclick={() =>
        d.checks.push({ _antares_id: id(), name: 'check_' + (d.checks.length + 1), clause: '' })}
      >Add check</Button
    >
    {#each d.checks as check, i (check._antares_id)}
      <section transition:slide animate:flip>
        <label>Name<Input bind:value={check.name} /></label>
        <label class="grow">Expression<Input bind:value={check.clause} /></label>
        <Button size="sm" variant="ghost" onclick={() => d.checks.splice(i, 1)}>Delete check</Button>
      </section>
    {:else}<p in:fade>No checks</p>{/each}
  {/if}
</div>

<style>
  section {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 12px;
    padding: 12px;
    border-top: 1px solid var(--border);
  }
  label {
    display: grid;
    gap: 4px;
    color: var(--muted-foreground);
    font-size: 12px;
  }
  p {
    text-align: center;
    color: var(--muted-foreground);
    padding: 24px;
  }
</style>
