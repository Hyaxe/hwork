<script lang="ts">
  import X from '@lucide/svelte/icons/x'
  import Plus from '@lucide/svelte/icons/plus'
  import { Select } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { needsValue, operators } from './sql'
  import { databases, type TableTab } from './state.svelte'
  import type { Table } from './types'

  let { tab, table, onapply }: { tab: TableTab; table: Table; onapply: () => void } = $props()
  let row = $state<HTMLElement>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const later = () => {
    clearTimeout(timer)
    timer = setTimeout(onapply, 350)
  }
  const now = () => {
    clearTimeout(timer)
    onapply()
  }
  $effect(() => {
    const focus = databases.focus
    if (focus?.target !== 'filter' || Date.now() - focus.at > 1000 || !tab.filters.length) return
    requestAnimationFrame(() => {
      const inputs = row?.querySelectorAll<HTMLInputElement>('[data-filter-value]')
      inputs?.[inputs.length - 1]?.focus()
    })
  })
</script>

<div
  bind:this={row}
  class="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-1.5"
  aria-label="Filters"
  role="group"
>
  {#each tab.filters as filter, index (filter)}
    <div
      animate:flip
      transition:slide
      class="flex h-7 max-w-full min-w-0 items-center rounded-md bg-muted text-xs shadow-[inset_0_0_0_1px_var(--input)]"
    >
      <Select
        aria-label="Column"
        class="h-7 max-w-40 bg-transparent font-mono font-[350] text-xs shadow-none"
        options={table.columns.map((c) => ({ value: c.name, label: c.name }))}
        bind:value={filter.column}
        onChange={now}
      />
      <Select
        aria-label="Condition"
        class="h-7 bg-transparent text-xs text-muted-foreground shadow-none"
        options={operators.map((o) => ({ value: o.value, label: o.label }))}
        bind:value={
          () => filter.operator, (value) => (filter.operator = value as typeof filter.operator)
        }
        onChange={now}
      />
      {#if needsValue(filter.operator)}
        <input
          transition:fade
          data-filter-value
          bind:value={filter.value}
          aria-label="Value for {filter.column}"
          placeholder="value"
          class="h-7 w-32 min-w-0 rounded-sm bg-transparent px-2 font-mono font-[350] text-foreground outline-none placeholder:text-faint focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
          oninput={later}
          onkeydown={(e) => {
            if (e.key === 'Enter') now()
          }}
        />
      {/if}
      <button
        class="grid size-7 shrink-0 place-items-center text-faint hover:text-foreground"
        aria-label="Remove filter on {filter.column}"
        onclick={() => {
          tab.filters.splice(index, 1)
          now()
        }}><X class="size-3.5" /></button
      >
    </div>
  {/each}
  <button
    class="flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
    onclick={() => {
      tab.filters.push({ column: table.columns[0].name, operator: 'equals', value: '' })
      databases.focus = { target: 'filter', at: Date.now() }
    }}><Plus class="size-3.5" />And</button
  >
  {#if tab.filters.length > 1}<button
      transition:fade
      class="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
      onclick={() => {
        tab.filters = []
        now()
      }}>Clear all</button
    >{/if}
</div>
