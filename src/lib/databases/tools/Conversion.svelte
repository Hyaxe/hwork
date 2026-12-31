<script lang="ts">
  import { Input, Button } from '$lib/ui'
  import type { ConversionPreview, ConversionChoices } from 'common/interfaces/conversion'
  import { convertSchema } from 'common/libs/conversion/convertSchema'
  import Virtual from './Virtual.svelte'
  import { words } from './helpers'
  let {
    preview,
    choices = $bindable(),
    blocked = $bindable()
  }: { preview: ConversionPreview; choices: ConversionChoices; blocked: boolean } = $props()
  let search = $state('')
  const result = $derived.by(() => {
    try {
      return { ...convertSchema(preview.model, preview.target, preview.facts, choices), error: '' }
    } catch (e) {
      return { ...preview, error: String(e) }
    }
  })
  const unresolved = $derived(result.differences.filter((d) => d.level === 'unresolved'))
  $effect(() => {
    blocked = !!result.error || !!unresolved.length
  })
  const fields = $derived(
    preview.tables.flatMap((t) =>
      t.columns.map((c) => ({ table: t.source, column: c.source, type: c.type }))
    )
  )
  function solve(key: string, value: string) {
    choices = { ...choices, solutions: { ...choices.solutions, [key]: value } }
  }
  function change(table: string, column: string, type: string) {
    choices = {
      ...choices,
      types: { ...choices.types, [table]: { ...choices.types?.[table], [column]: type } }
    }
  }
</script>

<div class="grid gap-2">
  <div class="flex items-center justify-between">
    Conversion · {result.tables.length} tables · {result.differences.length}
    {result.differences.length === 1 ? 'difference' : 'differences'}
    <Button size="sm" variant="ghost" onclick={() => (choices = {})}>Reset choices</Button>
  </div>
  {#if result.error}<p class="text-destructive">{result.error}</p>{/if}
  <Virtual
    rows={[...unresolved, ...result.differences.filter((d) => d.level !== 'unresolved')]}
    height={180}
    size={40}
  >
    {#snippet children(d)}
      <div class="flex items-center gap-2">
        <span
          class="w-24 shrink-0 text-xs {d.level === 'unresolved' || d.level === 'lossy'
            ? 'text-waiting'
            : 'text-muted-foreground'}">{words(d.level)}</span
        >
        <span
          class="min-w-0 grow truncate"
          title={[d.table, d.column, d.name, d.from, d.to].filter(Boolean).join(' ')}
          >{[d.table, d.column, d.name].filter(Boolean).join('.')} · {words(d.code)}
          {d.from ?? ''}
          {d.to ? ' → ' + d.to : ''}
          {d.count ?? ''}</span
        >
        {#if d.key && d.solutions?.length}<Input
            class="max-w-48"
            aria-label="Resolution"
            placeholder={d.proposal ?? d.solutions.join(' or ')}
            value={choices.solutions?.[d.key] ?? ''}
            onchange={(e) => solve(d.key!, e.currentTarget.value)}
          />
          {#if d.solutions.includes('nullable')}<Button
              size="xs"
              variant="outline"
              onclick={() => solve(d.key!, 'nullable')}>Allow NULL</Button
            >{/if}{/if}
      </div>
    {/snippet}</Virtual
  >
  <Input placeholder="Find table or column" bind:value={search} />
  <Virtual
    rows={fields.filter((f) => (f.table + '.' + f.column).toLowerCase().includes(search.toLowerCase()))}
    size={38}
    height={190}
  >
    {#snippet children(f)}<label class="flex items-center gap-2"
        ><span class="grow truncate">{f.table}.{f.column}</span><Input
          class="max-w-60 font-mono"
          placeholder={f.type}
          value={choices.types?.[f.table]?.[f.column] ?? ''}
          onchange={(e) => change(f.table, f.column, e.currentTarget.value)}
        /></label
      >{/snippet}
  </Virtual>
</div>
