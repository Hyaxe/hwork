<script lang="ts">
  import Search from '@lucide/svelte/icons/search'
  import { Button } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { age } from '$lib/app/format'
  import Section from './Section.svelte'

  let query = $state('')
  let limit = $state(8)
  const all = $derived(
    app.rows.filter((r) => r.archived && !r.owner).sort((a, b) => b.updated - a.updated)
  )
  const rows = $derived(
    all.filter((r) => (r.title + ' ' + r.folder).toLowerCase().includes(query.trim().toLowerCase()))
  )

  async function restore(id: string, title: string) {
    try {
      await call('workspace', 'archive', { id })
      await app.refresh()
      app.toast('Restored “' + title + '”', 'success', { label: 'Open', run: () => void app.open(id) })
    } catch (error) {
      app.error(error)
    }
  }
</script>

<Section
  title="Archived threads"
  text={all.length ? undefined : 'Threads you archive are kept here until you restore them.'}
>
  {#snippet actions()}
    {#if all.length > 8}
      <label transition:fade class="mr-2.5 flex h-7 w-52 items-center gap-2 rounded-md bg-muted px-2">
        <Search class="size-3.5 text-faint" />
        <input
          bind:value={query}
          oninput={() => (limit = 8)}
          placeholder="Search {all.length} threads"
          aria-label="Search archived threads"
          class="min-w-0 grow bg-transparent text-sm outline-none placeholder:text-faint"
        />
      </label>
    {/if}
  {/snippet}
  {#each rows.slice(0, limit) as row (row.id)}
    <div animate:flip transition:slide class="flex min-h-10 items-center gap-3 py-1">
      <button
        class="min-w-0 truncate text-left text-sm hover:underline hover:underline-offset-4"
        title="Open without restoring"
        onclick={() => app.open(row.id)}>{row.title}</button
      >
      {#if row.folder}<span
          transition:fade
          class="max-w-40 shrink-0 truncate text-xs text-faint"
          title={row.folder}>{app.projectName(row.folder)}</span
        >{/if}
      <span class="ml-auto shrink-0 text-xs text-faint tabular">{age(row.updated, app.now)}</span>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Restore {row.title}"
        onclick={() => restore(row.id, row.title)}>Restore</Button
      >
    </div>
  {:else}<p transition:slide class="py-3 text-sm text-muted-foreground">
      {query ? `No archived thread matches “${query}”.` : 'No archived threads.'}
    </p>{/each}
  {#if rows.length > limit}<div transition:slide class="py-1.5">
      <Button variant="ghost" size="sm" class="-ml-2.5" onclick={() => (limit += 40)}>Show more</Button>
    </div>{/if}
</Section>
