<script lang="ts">
  import Undo from '@lucide/svelte/icons/undo-2'
  import { call } from '$lib/api'
  import { Button, Dialog, Input, Select, Tip } from '$lib/ui'
  import { fade, flip } from '$lib/ui/motion'
  import { providerMarks, providerNames } from '$lib/app/format'
  import type { Alias, Kind, Price, Rates } from './usage'
  import { usage } from './usageView.svelte'

  let {
    provider,
    model,
    done,
    close
  }: { provider?: number; model?: string; done: () => unknown; close: () => void } = $props()

  const fields: { key: Kind; label: string }[] = [
    { key: 'input', label: 'Input' },
    { key: 'output', label: 'Output' },
    { key: 'cacheRead', label: 'Cache read' },
    { key: 'cacheWrite', label: 'Cache write' }
  ]
  type Row = {
    key: string
    provider: number
    model: string
    /** What was saved when the dialog opened. */
    price?: Price
    alias?: Alias
    target: string
    text: Record<Kind, string>
  }
  const blank = { input: '', output: '', cacheRead: '', cacheWrite: '' }
  const report = usage.report
  /** Every model with use, a saved price or a mapping. The one asked for comes first, then those without a price. */
  function start(): Row[] {
    const known = new Map<string, { provider: number; model: string; missing: boolean }>()
    const add = (row: { provider: number; model: string }, missing = false) => {
      const key = row.provider + ':' + row.model
      if (row.model !== 'Multiple models' && !known.has(key)) known.set(key, { ...row, missing })
    }
    if (provider !== undefined && model) add({ provider, model }, true)
    for (const row of report?.models ?? [])
      add({ provider: row.provider, model: row.model }, row.unpriced > 0)
    report?.prices.forEach((row) => add({ provider: row.provider, model: row.model }))
    report?.aliases.forEach((row) => add({ provider: row.provider, model: row.model }))
    return [...known]
      .map(([key, row]) => {
        const same = (other: { provider: number; model: string }) =>
          other.provider === row.provider && other.model === row.model
        const price = report?.prices.find(same)
        const alias = report?.aliases.find(same)
        return {
          key,
          provider: row.provider,
          model: row.model,
          missing: row.missing,
          price,
          alias,
          target: alias?.target ?? '',
          text: price
            ? (Object.fromEntries(fields.map((f) => [f.key, String(price[f.key])])) as Row['text'])
            : { ...blank }
        }
      })
      .toSorted((a, b) => Number(b.missing) - Number(a.missing))
  }
  let rows = $state(start())
  let listed = $state.raw<Record<string, Rates | null>>({})
  const names = rows.map((row) => row.model)
  call<(Rates | null)[]>('workspace', 'analytics', { op: 'prices', models: names }).then(
    (rates) => (listed = Object.fromEntries(names.map((name, i) => [name, rates[i]]))),
    () => {}
  )

  /** A name can belong to several providers, and a saved one may have no use any more. */
  const targets = (row: Row) => [
    { value: '', label: 'Itself' },
    ...[...new Set([...names, ...(row.alias ? [row.alias.target] : [])])]
      .filter((name) => name !== row.model)
      .toSorted()
      .map((name) => ({ value: name, label: name }))
  ]

  let search = $state('')
  const shown = $derived(rows.filter((row) => row.model.toLowerCase().includes(search.toLowerCase())))
  const custom = (row: Row) => !!row.target || fields.some((f) => row.text[f.key].trim())
  function reset(row: Row) {
    row.target = ''
    row.text = { ...blank }
  }

  let saving = $state(false)
  let error = $state('')
  /** Empty cells keep the listed price. Only a model without one needs all four. */
  function rates(row: Row): Rates | null {
    if (!fields.some((f) => row.text[f.key].trim())) return null
    return Object.fromEntries(
      fields.map(({ key, label }) => {
        const text = row.text[key].trim().replace(',', '.')
        const value = text ? Number(text) : listed[row.model]?.[key]
        if (value === undefined)
          throw new Error(`${row.model}: enter ${label.toLowerCase()} too, there is no listed price.`)
        if (!Number.isFinite(value) || value < 0 || value > 1e7)
          throw new Error(`${row.model}: ${label.toLowerCase()} is not a valid price.`)
        return [key, value]
      })
    ) as Rates
  }
  async function save() {
    saving = true
    error = ''
    try {
      const changes: Record<string, unknown>[] = []
      for (const row of rows) {
        const id = { provider: row.provider, model: row.model }
        const { target } = row
        if (target !== (row.alias?.target ?? ''))
          changes.push({ op: 'alias', alias: { ...id, target } })
        // A model that counts as another one uses the prices of that one.
        if (target) continue
        const next = rates(row)
        if (next && !fields.every((f) => row.price?.[f.key] === next[f.key]))
          changes.push({ op: 'price', price: { ...id, ...next } })
        if (!next && row.price) changes.push({ op: 'deletePrice', price: id })
      }
      for (const change of changes) await call('workspace', 'analytics', change)
      if (changes.length) await done()
      close()
    } catch (problem) {
      error = (problem as Error).message
    } finally {
      saving = false
    }
  }
</script>

<Dialog
  title="Model prices"
  description="USD per million tokens. Empty cells use the price list of {report?.pricesDate ??
    'this version'}."
  {close}
  class="w-[min(960px,calc(100vw-32px))]"
>
  <form
    id="prices"
    onsubmit={(event) => {
      event.preventDefault()
      void save()
    }}
  >
    {#if rows.length > 8}
      <Input class="mb-3" placeholder="Find a model" aria-label="Find a model" bind:value={search} />
    {/if}
    {#if rows.length}
      <table class="w-full table-fixed text-sm">
        <thead>
          <tr
            class="text-left text-xs text-muted-foreground [&>th]:px-1 [&>th]:pb-2 [&>th]:font-normal"
          >
            <th class="pl-0!">Model</th>
            <th class="w-[22%]">Count as</th>
            {#each fields as field (field.key)}<th class="w-[11%]">{field.label}</th>{/each}
            <th class="w-9"></th>
          </tr>
        </thead>
        <tbody>
          {#each shown as row (row.key)}
            <tr animate:flip in:fade class="[&>td]:px-1 [&>td]:py-1">
              <td class="pl-0!">
                <span class="flex items-center gap-2" title={row.model}
                  ><img
                    src={providerMarks[row.provider]}
                    alt={providerNames[row.provider]}
                    class="size-4 object-contain"
                  /><span class="truncate">{row.model}</span></span
                >
              </td>
              <td
                ><Select
                  class="w-full"
                  aria-label="Count {row.model} as"
                  bind:value={row.target}
                  options={targets(row)}
                /></td
              >
              {#each fields as field (field.key)}
                <td
                  ><Input
                    class="text-right tabular"
                    inputmode="decimal"
                    disabled={!!row.target}
                    placeholder={listed[row.model]?.[field.key]?.toString() ?? '–'}
                    aria-label="{field.label} price of {row.model}"
                    data-autofocus={row.model === model &&
                    row.provider === provider &&
                    field.key === 'input'
                      ? ''
                      : undefined}
                    bind:value={row.text[field.key]}
                  /></td
                >
              {/each}
              <td>
                {#if custom(row)}
                  <span transition:fade>
                    <Tip text="Back to automatic" side="left">
                      {#snippet children({ props })}<Button
                          {...props}
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Back to automatic for {row.model}"
                          onclick={() => reset(row)}><Undo /></Button
                        >{/snippet}
                    </Tip>
                  </span>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if !shown.length}<p in:fade class="py-6 text-center text-sm text-muted-foreground">
          No model matches.
        </p>{/if}
    {:else}
      <p class="py-6 text-center text-sm text-muted-foreground">
        Models appear here once they are used.
      </p>
    {/if}
  </form>
  {#snippet footer()}
    {#if error}<p in:fade role="alert" class="mr-auto self-center text-sm text-waiting">{error}</p>{/if}
    <Button variant="ghost" onclick={close}>Cancel</Button>
    <Button type="submit" form="prices" disabled={saving}>{saving ? 'Saving' : 'Save'}</Button>
  {/snippet}
</Dialog>
