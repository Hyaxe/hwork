<script lang="ts">
  import { onDestroy } from 'svelte'
  import Search from '@lucide/svelte/icons/search'
  import Check from '@lucide/svelte/icons/check'
  import { Button, Dialog, Progress, Select, Spinner, Switch } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { age } from '$lib/app/format'
  import Row from './Row.svelte'
  import Section from './Section.svelte'

  type Entry = { key: string; title: string; project: string; archived: boolean; updated: number }
  type Catalog = { token: string; name: string; items: Entry[] }
  type Imported = { id: string; added: number; archived: boolean }
  let catalog = $state.raw<Catalog | null>(null)
  let selected = $state.raw(new Set<string>())
  let query = $state('')
  let limit = $state(100)
  let archived = $state(false)
  let folder = $state('')
  let reading = $state(false)
  let running = $state<{ done: number; total: number } | null>(null)
  let stop = false
  let report = $state.raw<{ imported: { title: string; result: Imported }[]; failed: string[] } | null>(
    null
  )

  const api = <T,>(payload: object) =>
    call<T>('workspace', 'import', payload as Record<string, unknown>)
  const shown = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (catalog?.items ?? []).filter((e) =>
      words.every((w) => (e.project + ' ' + e.title).toLowerCase().includes(w))
    )
  })
  const all = $derived(shown.length > 0 && shown.every((e) => selected.has(e.key)))

  async function scan(includeArchived = archived, rescan = false) {
    reading = true
    try {
      const next = await api<Catalog | null>({
        catalog: true,
        includeArchived,
        rescan: rescan ? catalog?.token : undefined
      })
      if (!next) return
      catalog = next
      archived = includeArchived
      selected = new Set([...selected].filter((key) => next.items.some((e) => e.key === key)))
      report = null
    } catch (error) {
      app.error(error)
    } finally {
      reading = false
    }
  }
  function close() {
    stop = true
    if (catalog) void api({ release: catalog.token }).catch(() => {})
    catalog = null
    report = null
    selected = new Set()
    query = ''
  }
  onDestroy(close)
  function toggle(keys: string[], on: boolean) {
    const next = new Set(selected)
    for (const key of keys) on ? next.add(key) : next.delete(key)
    selected = next
  }
  async function run() {
    const entries = catalog!.items.filter((e) => selected.has(e.key))
    const imported: { title: string; result: Imported }[] = []
    const failed: string[] = []
    stop = false
    running = { done: 0, total: entries.length }
    for (const entry of entries) {
      if (stop) break
      try {
        imported.push({
          title: entry.title,
          result: await api<Imported>({ key: entry.key, details: true, folder })
        })
        toggle([entry.key], false)
      } catch (error) {
        failed.push(entry.title + ': ' + (error as Error).message)
      }
      running = { done: imported.length + failed.length, total: entries.length }
    }
    running = null
    if (catalog) report = { imported, failed }
    await app.refresh().catch(() => {})
  }
</script>

<Section title="Import">
  <Row
    id="import"
    label="Import from H3 Code"
    hint="Copies messages from an H3 database file. Accounts, attachments and permissions stay behind."
  >
    <Button variant="secondary" disabled={reading} onclick={() => scan()}
      >{#if reading && !catalog}<Spinner />{/if}Choose a file…</Button
    >
  </Row>
</Section>

{#if catalog}
  <Dialog
    title="Import from H3 Code"
    description={catalog.name}
    {close}
    class="h-[min(680px,86dvh)] w-[min(640px,calc(100vw-32px))]"
  >
    {#if report}
      <p in:fade class="text-sm">
        {report.imported.length === 1
          ? '1 thread imported'
          : report.imported.length + ' threads imported'}, {report.imported
          .reduce((sum, i) => sum + i.result.added, 0)
          .toLocaleString('en')} new messages.
      </p>
      {#each report.failed as problem (problem)}<p
          animate:flip
          transition:slide
          class="mt-2 text-sm text-destructive"
        >
          {problem}
        </p>{/each}
      <div in:fade class="mt-4 divide-y border-t">
        {#each report.imported as item (item.result.id)}
          <button
            animate:flip
            transition:slide
            class="flex h-9 w-full items-center gap-3 text-left text-sm hover:underline hover:underline-offset-4"
            onclick={() => {
              close()
              void app.open(item.result.id)
            }}
          >
            <span class="truncate">{item.title}</span>
            <span class="ml-auto shrink-0 text-xs text-faint"
              >{item.result.added ? item.result.added + ' new' : 'Up to date'}</span
            >
          </button>
        {/each}
      </div>
    {:else}
      <div
        in:fade
        class="sticky top-0 z-10 -mx-5 flex items-center gap-2 border-b bg-popover px-5 pb-3"
      >
        <label class="flex h-8 min-w-0 grow items-center gap-2 rounded-md bg-muted px-2.5">
          <Search class="size-4 text-faint" />
          <input
            data-autofocus
            bind:value={query}
            oninput={() => (limit = 100)}
            placeholder="Search projects and threads"
            aria-label="Search projects and threads"
            class="min-w-0 grow bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </label>
        <label class="flex items-center gap-2 text-sm text-muted-foreground"
          ><Switch
            bind:checked={() => archived, (on) => void scan(on, true)}
            disabled={!!running || reading}
          />Archived</label
        >
      </div>
      <div in:fade role="group" aria-label="Threads to import" class="-mx-2 pt-2">
        {#if shown.length}
          {@render option('Select all ' + shown.length.toLocaleString('en'), '', '', all, () =>
            toggle(
              shown.map((e) => e.key),
              !all
            )
          )}
        {/if}
        {#each shown.slice(0, limit) as entry (entry.key)}
          {@const on = selected.has(entry.key)}
          {@render option(
            entry.title,
            entry.project + (entry.archived ? ' · archived' : ''),
            entry.updated ? age(entry.updated, app.now) : '',
            on,
            () => toggle([entry.key], !on)
          )}
        {:else}<p class="py-8 text-center text-sm text-muted-foreground">
            {query ? 'No thread matches “' + query + '”.' : 'This file has no threads to import.'}
          </p>{/each}
        {#if shown.length > limit}<Button variant="ghost" size="sm" onclick={() => (limit += 200)}
            >Show more</Button
          >{/if}
      </div>
    {/if}
    {#snippet footer()}
      {#if report}
        <Button variant="ghost" onclick={() => (report = null)}>Import more</Button><Button
          onclick={close}>Done</Button
        >
      {:else if running}
        <div in:fade class="flex min-w-0 grow items-center gap-3 text-sm text-muted-foreground">
          <Progress value={running.done} max={running.total} class="h-1 w-40" />{running.done} of {running.total}
        </div>
        <Button variant="ghost" onclick={() => (stop = true)}>Stop</Button>
      {:else}
        <div in:fade class="mr-auto flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          Into
          <Select
            aria-label="Project for imported threads"
            class="w-48"
            bind:value={folder}
            options={[
              { value: '', label: 'No project' },
              ...app.folders.map((value) => ({ value, label: app.projectName(value), title: value }))
            ]}
          />
        </div>
        <Button disabled={!selected.size || reading} onclick={run}
          >{selected.size ? 'Import ' + selected.size : 'Import'}</Button
        >
      {/if}
    {/snippet}
  </Dialog>
{/if}

{#snippet option(label: string, detail: string, time: string, on: boolean, run: () => void)}
  <button
    role="checkbox"
    aria-checked={on}
    disabled={!!running}
    class="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm transition-colors hover:bg-accent"
    onclick={run}
  >
    <span
      class={[
        'grid size-4 shrink-0 place-items-center rounded-[4px]',
        on ? 'bg-primary text-primary-foreground' : 'shadow-[inset_0_0_0_1.5px_var(--faint)]'
      ]}
      >{#if on}<Check class="size-3" strokeWidth={3} />{/if}</span
    >
    <span class="truncate">{label}</span>
    {#if detail}<span transition:fade class="max-w-44 shrink-0 truncate text-xs text-faint"
        >{detail}</span
      >{/if}
    <span class="ml-auto shrink-0 text-xs text-faint tabular">{time}</span>
  </button>
{/snippet}
