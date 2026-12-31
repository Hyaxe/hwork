<script lang="ts">
  import { fade, slide } from '$lib/ui/motion'
  import { matchingColumns } from './explorer/columns'
  import { groups as objects } from './explorer/model'
  import Window from './explorer/Window.svelte'
  import { objectNames } from './state.svelte'
  import Table from '@lucide/svelte/icons/table-2'
  import Columns from '@lucide/svelte/icons/columns-3'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import History from '@lucide/svelte/icons/history'
  import EngineIcon from './EngineIcon.svelte'
  import Environment from './Production.svelte'
  import { databases } from './state.svelte'
  import type { Hit } from './types'

  const kinds = [
    { kind: 'connection', label: 'Connections' },
    { kind: 'table', label: 'Tables', icon: Table },
    { kind: 'column', label: 'Columns', icon: Columns },
    { kind: 'saved', label: 'Saved queries', icon: Bookmark },
    { kind: 'history', label: 'History', icon: History }
  ] as const
  const matches = $derived.by(() => {
    const terms = databases.query.trim().toLowerCase().split(/\s+/)
    const favorites = new Set<string>()
    return databases.profiles.flatMap((profile) => {
      const session = databases.session(profile.id)!
      return session.schemas
        .filter((row) => session.loaded.has(row.name))
        .flatMap((row) =>
          objects(row, session.can, favorites, terms).map(({ type, items }) => ({
            profile,
            row,
            type,
            items
          }))
        )
    })
  })
  // Older SQLite search snapshots use an empty name for the primary schema.
  function schemaOf(hit: Hit) {
    const session = databases.session(hit.id)
    return hit.schema || session?.can.defaultSchema || session?.schemas[0]?.name
  }
  const hits = $derived.by(() => {
    const terms = databases.query.trim().toLowerCase().split(/\s+/)
    const local = databases.profiles.flatMap((profile) =>
      matchingColumns(databases.session(profile.id)!, terms)
    )
    const remote = databases.searching ? [] : databases.hits
    return [
      ...local,
      ...remote.filter(
        (hit) =>
          hit.kind !== 'column' ||
          !local.some(
            (row) =>
              row.id === hit.id &&
              row.schema === schemaOf(hit) &&
              row.table === hit.table &&
              row.column === hit.column
          )
      )
    ]
  })
  const groups = $derived(
    kinds
      .map((k) => ({
        ...k,
        icon: 'icon' in k ? k.icon : null,
        hits: hits
          .filter(
            (h) =>
              h.kind === k.kind &&
              !(
                h.kind === 'table' &&
                matches.some(
                  (m) =>
                    m.profile.id === h.id &&
                    m.row.name === schemaOf(h) &&
                    ['table', 'view', 'materializedView'].includes(m.type) &&
                    m.items.some((i) => i.name === (h.table ?? h.title))
                )
              )
          )
          .slice(0, 25)
      }))
      .filter((g) => g.hits.length)
  )
  const words = $derived(databases.query.trim().split(/\s+/).filter(Boolean))
  /** Splits a label so the matched parts can be brighter. */
  function parts(text: string) {
    const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
    return pattern
      ? text.split(new RegExp('(' + pattern + ')', 'gi')).map((t, i) => ({ text: t, hit: i % 2 === 1 }))
      : [{ text, hit: false }]
  }
  const label = (hit: Hit) =>
    hit.kind === 'history'
      ? (hit.sql ?? hit.title).replace(/\s+/g, ' ')
      : hit.kind === 'column'
        ? (hit.table ? hit.table + '.' : '') + (hit.column ?? hit.title)
        : hit.title
</script>

{#key databases.query}
  {#each matches as match, index}
    {#if matches[index - 1]?.row !== match.row}
      <div in:fade class="mt-2 flex h-7 items-center gap-2 px-2 text-xs text-muted-foreground">
        <span class="truncate">{match.profile.name} · {match.row.name}</span>
      </div>
    {/if}
    <Window items={match.items}>
      {#snippet children(item)}
        <button
          data-row="0"
          class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-selected"
          onclick={() => {
            databases.expanded[match.profile.id] = true
            const key = match.profile.id + ':schema:' + match.row.name
            databases.expanded[key] = true
            databases.expanded[JSON.stringify([key, match.type])] = true
            databases.type('')
            if (['table', 'view', 'materializedView'].includes(match.type))
              void databases.openTable(match.profile.id, item.name, match.row.name)
            else
              databases.openObject(match.profile.id, match.type, match.row.name, item.name, item.table)
          }}
        >
          <span class="truncate"
            >{#each parts(item.name) as part}<span
                class={part.hit ? 'text-foreground' : 'text-muted-foreground'}>{part.text}</span
              >{/each}</span
          >
          <span class="ml-auto shrink-0 text-xs text-faint">{objectNames[match.type]}</span>
        </button>
      {/snippet}
    </Window>
  {/each}
{/key}
{#each groups as group (group.kind)}
  <div class="mt-2 flex h-7 items-center px-2 text-xs font-medium text-muted-foreground first:mt-0">
    {group.label}
  </div>
  {#each group.hits as hit, index (index)}
    <button
      data-row="0"
      class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-muted-foreground outline-none hover:bg-muted focus-visible:bg-selected"
      title={hit.sql ?? (hit.table ? hit.table + (hit.column ? '.' + hit.column : '') : undefined)}
      onclick={() => databases.openHit(hit)}
    >
      {#if group.icon}<group.icon
          class="size-3.5 text-faint"
        />{:else if databases.profile(hit.id)}<EngineIcon
          engine={databases.profile(hit.id)!.engine}
        />{/if}
      <span class={['min-w-0 truncate', hit.kind === 'history' && 'font-mono font-[350] text-xs']}
        >{#each parts(label(hit)) as part, i (i)}<span class={part.hit ? 'text-foreground' : ''}
            >{part.text}</span
          >{/each}</span
      >
      {#if hit.kind === 'connection' && databases.profile(hit.id)}<Environment
          environment={databases.profile(hit.id)!.environment}
        />{/if}
      {#if hit.kind !== 'connection'}<span
          transition:fade
          class="ml-auto max-w-[45%] shrink-0 truncate pl-2 text-xs text-faint"
          >{databases.profile(hit.id)?.name}</span
        >{/if}
    </button>
  {/each}
{:else}
  {#if !databases.searching && !matches.length}<p
      transition:slide
      class="px-2 py-2 text-sm text-muted-foreground"
    >
      Nothing matches "{databases.query.trim()}".
    </p>{/if}
{/each}
