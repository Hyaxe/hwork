<script lang="ts">
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import Star from '@lucide/svelte/icons/star'
  import Play from '@lucide/svelte/icons/play'
  import Copy from '@lucide/svelte/icons/copy'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Insert from '@lucide/svelte/icons/text-cursor-input'
  import { app } from '$lib/app/app.svelte'
  import { age } from '$lib/app/format'
  import { ContextMenu } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import TreeRow from './TreeRow.svelte'
  import { databases } from './state.svelte'
  import type { Entry, Profile } from './types'

  let { profile, entry, depth }: { profile: Profile; entry: Entry; depth: number } = $props()
  const tab = $derived(databases.tab)
  const current = $derived(!!entry.title && tab?.kind === 'query' && tab.saved?.key === entry.id)
  const open = () => databases.openEntry(profile.id, entry)
</script>

<TreeRow
  {depth}
  label={entry.title ?? entry.sql}
  title={entry.sql}
  {current}
  onclick={open}
  drag={entry.sql}
>
  {#snippet icon()}{#if entry.favorite}<Star
        class="size-3.5 fill-current text-faint"
      />{:else if entry.title}<Bookmark class="size-3.5 text-faint" />{/if}{/snippet}
  {#if entry.title}<span in:fade class="truncate">{entry.title}</span>
    {#if entry.folder}<span
        transition:fade
        class="ml-auto max-w-[40%] shrink-0 truncate text-xs text-faint">{entry.folder}</span
      >{/if}
  {:else}<span in:fade class="truncate font-mono font-[350] text-xs text-muted-foreground"
      >{entry.sql.replace(/\s+/g, ' ')}</span
    ><span in:fade class="ml-auto shrink-0 text-xs text-faint tabular">{age(entry.time, app.now)}</span
    >{/if}
  {#snippet menu()}
    <ContextMenu.Item onSelect={open}><Bookmark />Open</ContextMenu.Item>
    <ContextMenu.Item onSelect={() => databases.openConnection(profile.id, entry.sql, true)}
      ><Play />Open and run in read mode</ContextMenu.Item
    >
    {#if tab?.kind === 'query' && tab.connection === profile.id}<ContextMenu.Item
        onSelect={() => setTimeout(() => databases.insertText?.(entry.sql), 60)}
        ><Insert />Insert in editor</ContextMenu.Item
      >{/if}
    <ContextMenu.Item onSelect={() => databases.copy(entry.sql, 'Copied SQL')}
      ><Copy />Copy SQL</ContextMenu.Item
    >
    {#if entry.title}<ContextMenu.Item onSelect={() => databases.star(profile.id, entry)}
        ><Star />{entry.favorite ? 'Remove from top' : 'Keep at the top'}</ContextMenu.Item
      >{/if}
    <ContextMenu.Separator />
    <ContextMenu.Item tone="danger" onSelect={() => databases.forget(profile.id, entry)}
      ><Trash />Remove</ContextMenu.Item
    >
  {/snippet}
</TreeRow>
