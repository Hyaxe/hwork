<script lang="ts">
  import { untrack } from 'svelte'
  import Layers from '@lucide/svelte/icons/layers'
  import Folder from '@lucide/svelte/icons/folder'
  import { Button, Spinner } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { databases, dismissed, objectNames, type ObjectType } from '../state.svelte'
  import type { Profile } from '../types'
  import { sessions } from '../sessions.svelte'
  import { size, groups, favoriteKey, type Schema } from './model'
  import SchemaMenu from './SchemaMenu.svelte'
  import Window from './Window.svelte'
  import TreeRow from '../TreeRow.svelte'
  import TableNode from '../TableNode.svelte'
  let {
    profile,
    row,
    inline,
    system = false,
    favorites,
    star
  }: {
    profile: Profile
    row: Schema
    inline: boolean
    system?: boolean
    favorites: Set<string>
    star: (key: string) => void
  } = $props()
  const session = $derived(sessions.get(profile.id, profile.engine))
  const schema = $derived(row.name)
  const key = $derived(profile.id + ':schema:' + schema)
  const depth = $derived(inline ? 1 : system ? 3 : 2)
  const open = $derived(inline || !!databases.expanded[key])
  const toggle = () => (databases.expanded[key] = !open)
  const loaded = $derived(session.loaded.has(schema))
  let error = $state('')
  async function read() {
    error = ''
    try {
      await session.open(schema)
    } catch (e) {
      if (!dismissed(e)) error = (e as Error).message
    }
  }
  $effect(() => {
    if (open && !loaded) untrack(() => void read())
  })
  const list = $derived(open && loaded ? groups(row, session.can, favorites) : [])
  const part = (type: ObjectType) => JSON.stringify([key, type])
  const expanded = (type: ObjectType) => databases.expanded[part(type)] ?? type === 'table'
  const flip = (type: ObjectType) => (databases.expanded[part(type)] = !expanded(type))
  const label = (type: ObjectType) =>
    type === 'function' && session.can.functionTerm === 'macro'
      ? 'Macros'
      : objectNames[type][0].toUpperCase() + objectNames[type].slice(1) + 's'
</script>

{#if !inline}
  <TreeRow
    depth={system ? 2 : 1}
    label={schema}
    {open}
    ontoggle={toggle}
    onclick={toggle}
    drag={schema}
  >
    {#snippet icon()}<Layers class="size-3.5 text-faint" />{/snippet}
    <span class="truncate">{schema}</span>
    {#if row.attached}<span class="text-xs text-faint">Attached</span>{/if}
    {#if row.size > 0}<span class="ml-auto text-xs text-faint">{size(row.size)}</span>{/if}
    {#snippet menu()}<SchemaMenu {profile} {row} />{/snippet}
  </TreeRow>
{/if}
{#if open}
  <div transition:slide>
    {#if error}<div in:fade class="pl-8 text-xs text-destructive">
        {error}
        <Button size="xs" variant="secondary" onclick={read}>Retry</Button>
      </div>
    {:else if !loaded}<div in:fade class="flex items-center gap-2 py-2 pl-8 text-xs text-faint">
        <Spinner />Loading objects
      </div>
    {:else}
      {#each list as group (group.type)}
        <TreeRow
          {depth}
          label={label(group.type)}
          open={expanded(group.type)}
          ontoggle={() => flip(group.type)}
          onclick={() => flip(group.type)}
        >
          {#snippet icon()}<Folder class="size-3.5 text-faint" />{/snippet}
          <span class="truncate text-muted-foreground">{label(group.type)}</span><span
            class="ml-auto text-xs text-faint tabular">{group.items.length}</span
          >
          {#snippet menu()}<SchemaMenu {profile} {row} group={group.type} />{/snippet}
        </TreeRow>
        {#if expanded(group.type)}
          <div transition:slide>
            <Window items={group.items} depth={depth + 1}>
              {#snippet children(item)}
                <TableNode
                  {profile}
                  {row}
                  {item}
                  type={group.type}
                  depth={depth + 1}
                  favorite={favorites.has(favoriteKey(schema, item.name))}
                  {star}
                />
              {/snippet}
            </Window>
          </div>
        {/if}
      {:else}<p in:fade class="py-2 pl-8 text-xs text-faint">No objects yet</p>{/each}
    {/if}
  </div>
{/if}
