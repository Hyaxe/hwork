<script lang="ts">
  import { untrack } from 'svelte'
  import { Button, Dialog, Input, Select } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import type { TableField } from 'common/interfaces/antares'
  import type { Customizations } from 'common/interfaces/customizations'
  import {
    draftFromField,
    applyDraft,
    hasOnUpdate,
    defaultPreview,
    expressionSuggestions
  } from './columnDefault'
  import { options } from './table'
  let {
    field,
    can,
    group,
    close
  }: { field: TableField; can: Customizations; group: string; close: () => void } = $props()
  const stores = $derived(can.generatedStorages ?? [])
  let draft = $state(untrack(() => draftFromField(field, stores, can.backslashEscapes)))
  const patch = $derived(applyDraft(field, draft, group, can.backslashEscapes))
  const kinds = $derived([
    { value: 'noval', label: 'No default' },
    { value: 'custom', label: 'Value' },
    ...(can.nullable ? [{ value: 'null', label: 'NULL' }] : []),
    ...(can.autoIncrement && group === 'integer'
      ? [{ value: 'autoincrement', label: 'Auto increment' }]
      : []),
    { value: 'expression', label: 'Expression' },
    ...(can.generatedColumns ? [{ value: 'generated', label: 'Generated' }] : [])
  ])
</script>

<Dialog title={'Default for ' + field.name} {close}>
  <div class="grid gap-3 text-sm">
    <Select aria-label="Default kind" options={kinds} bind:value={draft.type} />
    {#key draft.type}
      <div in:fade class="grid gap-2">
        {#if draft.type === 'custom'}<Input
            aria-label="Value"
            placeholder="Value without quotes"
            bind:value={draft.custom}
          />
        {:else if draft.type === 'expression'}<Input
            aria-label="Expression"
            placeholder="SQL expression"
            bind:value={draft.expression}
          />
          {#each expressionSuggestions(field, can) as value}<Button
              size="sm"
              variant="ghost"
              onclick={() => (draft.expression = value)}>{value}</Button
            >{/each}
        {:else if draft.type === 'generated'}<Input
            aria-label="Generated expression"
            placeholder="SQL expression"
            bind:value={draft.generated}
          />
          {#if stores.length > 1}<Select
              aria-label="Storage"
              options={options(stores)}
              bind:value={draft.storage}
            />{/if}{/if}
        {#if can.onUpdate && hasOnUpdate(draft.type)}<label
            >On update<Input bind:value={draft.onUpdate} /></label
          >{/if}
        <code class="break-all text-muted-foreground">{defaultPreview(patch, stores)}</code>
      </div>
    {/key}
  </div>
  {#snippet footer()}<Button variant="ghost" onclick={close}>Cancel</Button><Button
      disabled={(draft.type === 'generated' && !patch.generated) ||
        (draft.type === 'expression' && !draft.expression.trim())}
      onclick={() => {
        Object.assign(field, patch)
        if (draft.type === 'null') field.nullable = true
        close()
      }}>Apply</Button
    >{/snippet}
</Dialog>
