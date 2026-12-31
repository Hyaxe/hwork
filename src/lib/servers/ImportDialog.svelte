<script lang="ts">
  import { onMount } from 'svelte'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { Button, Dialog, Input, Spinner } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { formatAddress } from './address'
  import { servers } from './state.svelte'
  import type { Draft } from './types'

  type Row = Pick<Draft, 'name' | 'host' | 'port' | 'username' | 'auth' | 'keyPath'>
  let rows = $state<{ row: Row; key: string; exists: boolean; chosen: boolean }[]>([])
  let loading = $state(true)
  let saving = $state(false)
  let error = $state('')
  const open = $derived(rows.filter((item) => !item.exists))
  const chosen = $derived(open.filter((item) => item.chosen))

  onMount(async () => {
    try {
      const found = await call<Row[]>('servers', 'import')
      rows = found.map((row, index) => ({
        row,
        key: index + row.name,
        chosen: false,
        exists: servers.visible.some(
          (s) => s.host === row.host && s.port === row.port && s.username === row.username
        )
      }))
    } catch (reason) {
      error = (reason as Error).message
    }
    loading = false
  })
  function close() {
    servers.dialog = null
  }
  async function add() {
    saving = true
    error = ''
    let count = 0
    for (const item of chosen)
      try {
        await call('servers', 'save', item.row)
        item.exists = true
        count++
      } catch (reason) {
        error = `${item.row.name}: ${(reason as Error).message}`
        break
      }
    await servers.refresh()
    saving = false
    if (count) app.toast(`${count} ${count === 1 ? 'server' : 'servers'} added.`, 'success')
    if (!error) close()
  }
</script>

<Dialog
  title="Import from SSH config"
  description="Hosts in ~/.ssh/config on this computer. Pick the ones you want."
  {close}
>
  {#if loading}
    <div in:fade class="flex items-center gap-2 py-4 text-sm text-muted-foreground">
      <Spinner />Reading the file
    </div>
  {:else if !rows.length}
    <p in:fade class="py-2 text-sm text-muted-foreground">
      {error || 'No hosts found. The file is missing, or it only holds patterns such as Host *.'}
    </p>
  {:else}
    {#if open.length > 1}
      <label transition:fade class="flex h-8 items-center gap-2.5 px-2 text-sm text-muted-foreground">
        <Input
          type="checkbox"
          checked={chosen.length === open.length}
          indeterminate={chosen.length > 0 && chosen.length < open.length}
          onchange={(event) => {
            for (const item of open) item.chosen = event.currentTarget.checked
          }}
        />
        Select all
      </label>
    {/if}
    <ul in:fade>
      {#each rows as item (item.key)}
        <li animate:flip transition:slide>
          <label
            class={[
              'flex h-9 items-center gap-2.5 rounded-md px-2 text-sm',
              item.exists ? 'text-faint' : 'hover:bg-muted'
            ]}
          >
            <Input type="checkbox" disabled={item.exists || saving} bind:checked={item.chosen} />
            <span class="shrink-0">{item.row.name}</span>
            <span class="min-w-0 truncate font-mono text-xs text-muted-foreground"
              >{formatAddress(item.row)}</span
            >
            <span
              title={item.row.keyPath ?? undefined}
              class="ml-auto shrink-0 text-xs text-muted-foreground"
              >{item.exists
                ? 'Already added'
                : item.row.auth === 'key'
                  ? 'Private key'
                  : 'SSH agent'}</span
            >
          </label>
        </li>
      {/each}
    </ul>
    {#if error}<p transition:slide class="mt-2 text-sm text-destructive" role="alert">{error}</p>{/if}
  {/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={close}>{rows.length ? 'Cancel' : 'Close'}</Button>
    {#if rows.length}
      <Button disabled={!chosen.length || saving} onclick={add}
        >{chosen.length
          ? `Add ${chosen.length} ${chosen.length === 1 ? 'server' : 'servers'}`
          : 'Add servers'}</Button
      >
    {/if}
  {/snippet}
</Dialog>
