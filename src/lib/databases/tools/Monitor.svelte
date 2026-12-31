<script lang="ts">
  import { onMount } from 'svelte'
  import { Button, Input, Select, Spinner } from '$lib/ui'
  import { slide } from '$lib/ui/motion'
  import type { ServerVariablesResult } from 'common/interfaces/antares'
  import type { Session } from '../sessions.svelte'
  import { message, words, print } from './helpers'
  import Virtual from './Virtual.svelte'
  let { session, processes, readonly }: { session: Session; processes: boolean; readonly?: boolean } =
    $props()
  type Row = Record<string, unknown>
  let rows = $state.raw<Row[]>([]),
    columns = $state.raw<string[]>([]),
    busy = $state(false),
    error = $state(''),
    search = $state(''),
    seconds = $state(0),
    active = $state(''),
    copied = $state('')
  const visible = $derived(
    rows.filter((r) =>
      Object.values(r).some((v) => String(v).toLowerCase().includes(search.toLowerCase()))
    )
  )
  const id = (row: Row) => String(processes ? row.id : row.name)
  const current = $derived(visible.find((r) => id(r) === active))
  async function refresh(kill?: string) {
    if (busy) return
    busy = true
    error = ''
    try {
      if (kill) await session.ask('kill-process', { pid: Number(kill) })
      if (processes) {
        rows = await session.ask('get-processes')
        columns = Object.keys(rows[0] ?? {})
      } else {
        const data = await session.ask<ServerVariablesResult>('get-variables')
        rows = data.rows.map((r) => ({ ...r }))
        columns = data.columns
      }
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      copied = text
    } catch (e) {
      error = message(e)
    }
  }
  onMount(() => {
    void refresh()
  })
  $effect(() => {
    if (seconds) {
      const timer = setInterval(() => {
        if (!document.hidden) void refresh()
      }, seconds * 1000)
      return () => clearInterval(timer)
    }
  })
</script>

<div class="flex items-center gap-2 border-b p-2">
  <Input
    placeholder={processes ? 'Find process' : 'Find variable or value'}
    class="max-w-72"
    bind:value={search}
  />
  <span class="mr-auto text-xs text-muted-foreground">{visible.length} results</span>
  {#if processes}<Select
      aria-label="Auto refresh"
      options={[0, 1, 2, 5, 10, 30, 60].map((value) => ({
        value,
        label: value ? 'Every ' + value + ' s' : 'Auto refresh off'
      }))}
      bind:value={seconds}
    />{/if}
  <Button variant="outline" size="sm" disabled={busy} onclick={() => refresh()}
    >{#if busy}<Spinner />{/if}Refresh</Button
  >
</div>
{#if error}<p class="p-3 text-destructive">{error}</p>{/if}
{#if visible.length}
  <div class="flex min-h-0 grow flex-col overflow-x-auto">
    <div class="flex min-h-0 flex-col" style:min-width="{columns.length * 144}px">
      <div class="flex h-8 shrink-0 items-center border-b bg-sidebar text-xs text-muted-foreground">
        {#each columns as field}<span class="flex-1 truncate px-3">{words(field)}</span>{/each}
      </div>
      <Virtual rows={visible} height={2000}>
        {#snippet children(row)}
          <button
            class="flex h-full w-full items-center border-b text-left font-mono text-xs hover:bg-accent {current ===
            row
              ? 'bg-selected'
              : ''}"
            onclick={() => (active = id(row))}
          >
            {#each columns as field}<span class="flex-1 truncate px-3" title={String(row[field] ?? '')}
                >{row[field] ?? ''}</span
              >{/each}</button
          >
        {/snippet}</Virtual
      >
    </div>
  </div>
{:else if !busy}<p class="m-auto text-muted-foreground">
    No matching {processes ? 'processes' : 'variables'}.
  </p>{/if}
{#if current}
  <div transition:slide class="max-h-[42%] overflow-auto border-t p-3">
    <div class="flex items-center gap-2">
      <b class="mr-auto">{active}</b>
      <Button size="sm" variant="outline" onclick={() => copy(print(current))}>Copy row</Button>
      {#if processes && !readonly}<Button
          variant="destructive"
          size="sm"
          disabled={busy}
          onclick={() => refresh(active)}>Kill process</Button
        >{/if}
      <Button size="sm" variant="ghost" onclick={() => (active = '')}>Close</Button>
    </div>
    {#each columns as field}{#if current[field] != null}
        <div class="flex items-start gap-2 pt-2">
          <span class="w-36 shrink-0 text-muted-foreground">{words(field)}</span>
          <pre class="grow text-xs break-all whitespace-pre-wrap">{current[field]}</pre>
          <Button size="xs" variant="ghost" onclick={() => copy(String(current?.[field]))}
            >{copied === String(current[field]) ? 'Copied' : 'Copy'}</Button
          >
        </div>
      {/if}{/each}
  </div>{/if}
