<script lang="ts">
  import X from '@lucide/svelte/icons/x'
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import { Button, Dialog, Spinner } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { databases, type TableTab } from './state.svelte'
  import type { Scalar } from './types'

  let { tab }: { tab: TableTab } = $props()
  const profile = $derived(databases.profile(tab.connection))
  const production = $derived(profile?.environment === 'production')
  const label = (key: Record<string, Scalar>) =>
    Object.entries(key)
      .map(([name, value]) => name + ' ' + value)
      .join(', ')
  const groups = $derived([
    {
      title: 'Delete',
      tone: 'text-destructive',
      items: Object.entries(tab.deletes).map(([id, d]) => ({
        id,
        name: label(d.key),
        values: [] as { name: string; before?: Scalar; after: Scalar }[]
      }))
    },
    {
      title: 'Update',
      tone: 'text-waiting',
      items: Object.entries(tab.edits)
        .filter(([id]) => !tab.deletes[id])
        .map(([id, e]) => ({
          id,
          name: label(e.key),
          values: Object.entries(e.values).map(([name, after]) => ({
            name,
            before: e.before[name],
            after
          }))
        }))
    },
    {
      title: 'Insert',
      tone: 'text-positive',
      items: tab.inserts.toReversed().map((i) => ({
        id: i.id,
        name: 'new row',
        values: tab.names.flatMap((name, c) =>
          i.row[c] === undefined
            ? []
            : [{ name, before: undefined as Scalar | undefined, after: i.row[c] as Scalar }]
        )
      }))
    }
  ])
  let preview = $state.raw<string[]>([]),
    error = $state('')
  $effect(() => {
    const params = databases.updates(tab)
    let active = true
    preview = []
    error = ''
    if (params.rows.length)
      void databases
        .session(tab.connection)
        ?.ask<string[]>('preview-table-rows-update', params)
        .then(
          (sql) => {
            if (active) preview = sql
          },
          (e) => {
            if (active) error = String(e)
          }
        )
    return () => (active = false)
  })
  let page = $state(0)
  const slice = 100
  const total = $derived(Math.ceil(tab.pending / slice))
  const visible = $derived(
    groups.map((group, i) => {
      const first = page * slice - groups.slice(0, i).reduce((n, g) => n + g.items.length, 0)
      return { ...group, items: group.items.slice(Math.max(0, first), Math.max(0, first + slice)) }
    })
  )
  $effect(() => {
    if (page >= total) page = Math.max(0, total - 1)
  })
  const close = () => (databases.dialog = null)
  $effect(() => {
    if (!tab.pending) close()
  })
</script>

{#snippet value(content: Scalar)}
  {#if content === null}<span in:fade class="text-faint italic">NULL</span
    >{:else if content === ''}<span in:fade class="text-faint italic">empty</span>{:else}<span
      in:fade
      class="break-all"
      >{String(content).length > 160 ? String(content).slice(0, 160) + '…' : content}</span
    >{/if}
{/snippet}

<Dialog
  title="Review changes to {tab.table}"
  description={profile?.name + (production ? ' is production.' : '')}
  {close}
  class="w-[min(640px,calc(100vw-32px))]"
>
  {#if preview.length}
    <details class="mb-2 text-xs">
      <summary class="cursor-pointer py-2">Preview SQL updates</summary>
      <pre
        class="max-h-48 overflow-auto rounded-md bg-well p-2 whitespace-pre-wrap select-text">{preview.join(
          '\n'
        )}</pre>
    </details>
  {/if}
  {#if error}<p in:fade class="text-destructive" role="alert">{error}</p>{/if}
  {#if groups.filter((g) => g.items.length).length > 1 || tab.inserts.length > 1}<p
      in:fade
      class="text-xs text-muted-foreground"
    >
      Deletes, updates and individual inserts commit separately. If a step fails, earlier steps stay
      saved.
    </p>{/if}
  {#if total > 1}
    <div in:fade class="flex items-center gap-2 text-xs text-muted-foreground">
      <Button size="sm" variant="ghost" disabled={!page} onclick={() => page--}>Previous</Button>
      Page {page + 1} of {total}
      <Button size="sm" variant="ghost" disabled={page + 1 >= total} onclick={() => page++}>Next</Button
      >
    </div>
  {/if}
  <div class="flex flex-col">
    {#each visible as group (group.title)}
      {#each group.items as item (item.id)}
        <div
          animate:flip
          transition:slide
          class="group flex items-start gap-3 border-b border-border/50 py-2 text-xs last:border-0"
        >
          <span class={['w-12 shrink-0 font-medium', group.tone]}>{group.title}</span>
          <div class="min-w-0 grow font-mono font-[350]">
            <p class="text-secondary-foreground">{item.name}</p>
            {#each item.values as change (change.name)}
              <p animate:flip transition:slide class="mt-1 flex flex-wrap items-center gap-x-2">
                <span class="text-muted-foreground">{change.name}</span>
                {#if group.title === 'Update'}<span transition:fade class="text-faint line-through"
                    >{@render value(change.before ?? null)}</span
                  ><ArrowRight class="size-3 text-faint" />{/if}
                {@render value(change.after)}
              </p>
            {/each}
            {#if group.title === 'Insert' && !item.values.length}<p
                transition:slide
                class="mt-1 font-sans text-destructive"
              >
                Fill in at least one value.
              </p>{/if}
            {#if tab.failures[item.id]}<p transition:slide class="mt-1.5 text-destructive" role="alert">
                {tab.failures[item.id]}
              </p>{/if}
          </div>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Drop this change"
            title="Drop this change"
            disabled={tab.applying}
            onclick={() => databases.revert(tab, item.id)}><X /></Button
          >
        </div>
      {/each}
    {/each}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={close}>Keep editing</Button>
    <Button
      data-autofocus
      disabled={tab.applying || tab.inserts.some((i) => i.row.every((v) => v === undefined))}
      onclick={async () => (await databases.apply(tab)) && close()}
      >{#if tab.applying}<Spinner class="text-current" />{/if}Save {tab.pending === 1
        ? '1 change'
        : tab.pending + ' changes'}</Button
    >
  {/snippet}
</Dialog>
