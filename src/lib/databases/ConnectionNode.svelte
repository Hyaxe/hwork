<script lang="ts">
  import Activity from '@lucide/svelte/icons/activity'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import Puzzle from '@lucide/svelte/icons/puzzle'
  import Users from '@lucide/svelte/icons/users'
  import Gauge from '@lucide/svelte/icons/gauge'
  import Sliders from '@lucide/svelte/icons/sliders-horizontal'
  import Copy from '@lucide/svelte/icons/copy'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import Code from '@lucide/svelte/icons/square-terminal'
  import Lock from '@lucide/svelte/icons/lock-keyhole'
  import { untrack } from 'svelte'
  import Refresh from '@lucide/svelte/icons/rotate-cw'
  import Pencil from '@lucide/svelte/icons/pencil'
  import CopyPlus from '@lucide/svelte/icons/copy-plus'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Plug from '@lucide/svelte/icons/plug-zap'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import History from '@lucide/svelte/icons/history'
  import { sessions } from './sessions.svelte'
  import { splitSchemas } from './explorer/model'
  import Layers from '@lucide/svelte/icons/layers'
  import SchemaNode from './explorer/SchemaNode.svelte'
  import SchemaMenu from './explorer/SchemaMenu.svelte'
  import Window from './explorer/Window.svelte'
  import { attempt } from './explorer/actions'
  import { isFile } from './types'
  import { Button, ContextMenu, Spinner, Tip } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import EngineIcon from './EngineIcon.svelte'
  import EntryNode from './EntryNode.svelte'
  import Environment from './Production.svelte'
  import TreeRow from './TreeRow.svelte'
  import { databases, dismissed } from './state.svelte'
  import type { Profile } from './types'

  let { profile }: { profile: Profile } = $props()
  const open = $derived(!!databases.expanded[profile.id])
  const session = $derived(sessions.get(profile.id, profile.engine))
  const can = $derived(session.can)
  const { regular: schemas, system } = $derived(splitSchemas(session.schemas, can))
  const connected = $derived(session.state === 'open')
  const connecting = $derived(session.state === 'connecting')
  const failure = $derived(session.error && !dismissed(session.error) ? session.error : '')
  const storageKey = untrack(() => 'hwork.database.favorites.' + profile.id)
  function stored() {
    try {
      return new Set<string>(JSON.parse(localStorage.getItem(storageKey) ?? '[]'))
    } catch {
      return new Set<string>()
    }
  }
  let favorites = $state.raw(stored())
  function star(key: string) {
    const next = new Set(favorites)
    if (!next.delete(key)) next.add(key)
    favorites = next
    try {
      localStorage.setItem(storageKey, JSON.stringify([...next]))
    } catch {}
  }
  function connect() {
    databases.expanded[profile.id] = true
    void databases.loadLibrary(profile.id)
    void attempt(async () => {
      await session.connect()
      const row = databases.profile(profile.id)
      if (row) row.unlocked = true
      if (profile.attached?.length && !session.schemas.some((row) => 'attached' in row))
        await session.read()
    })
  }
  const toggle = () => (open ? (databases.expanded[profile.id] = false) : connect())
  const tool = (kind: 'users' | 'processes' | 'variables') => databases.openTool(profile.id, kind)
  const dialog = (kind: 'extensions' | 'attach' | 'schema') =>
    (databases.dialog = { kind, connection: profile.id })
  const library = $derived(databases.libraries[profile.id] ?? [])
  const saved = $derived(
    library
      .filter((e) => e.title)
      .sort(
        (a, b) =>
          Number(b.favorite) - Number(a.favorite) ||
          a.folder.localeCompare(b.folder) ||
          a.title!.localeCompare(b.title!)
      )
  )
  const history = $derived(library.filter((e) => !e.title))

  const expanded = (part: string, fallback = false) =>
    databases.expanded[profile.id + ':' + part] ?? fallback
  const flip = (part: string, fallback = false) =>
    (databases.expanded[profile.id + ':' + part] = !expanded(part, fallback))
  const where = $derived(
    profile.connString
      ? 'Connection string'
      : isFile(profile.engine)
        ? (profile.file ?? '')
        : profile.user + '@' + profile.host + ':' + profile.port + '/' + profile.database
  )
  const query = () => databases.newQuery(profile.id)
</script>

<TreeRow
  depth={0}
  label={profile.name}
  title={databases.label(profile) + ' · ' + session.state + '\n' + where}
  {open}
  ontoggle={toggle}
  onclick={toggle}
>
  {#snippet icon()}<EngineIcon
      engine={profile.engine}
      class={'size-4 ' + (profile.unlocked ? 'text-secondary-foreground' : 'text-faint')}
    />{/snippet}
  <span class={['truncate', profile.unlocked ? 'text-foreground' : 'text-muted-foreground']}
    >{profile.name}</span
  >
  <Environment environment={profile.environment} />
  <span class="ml-auto shrink-0 text-faint group-hover:opacity-0 group-focus-within:opacity-0">
    {#if connecting}<Spinner />{:else if failure}<span class="text-xs text-destructive">Error</span>
    {:else if connected}<Plug class="size-3.5 text-positive" aria-label="Connected" />
    {:else if !profile.unlocked}<Lock class="size-3.5" aria-label="Locked" />
    {:else}<span class="text-xs">Closed</span>{/if}
  </span>
  {#snippet actions()}
    <Tip text="New query">
      {#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-xs"
          tabindex={-1}
          aria-label="New query on {profile.name}"
          onclick={(e: MouseEvent) => {
            e.stopPropagation()
            query()
          }}><Code /></Button
        >{/snippet}
    </Tip>
  {/snippet}
  {#snippet menu()}
    <ContextMenu.Item onSelect={query}><Code />New query</ContextMenu.Item>
    {#if connected || connecting}
      <ContextMenu.Item onSelect={() => attempt(() => session.disconnect())}
        ><Plug />{connecting ? 'Cancel connection' : 'Disconnect'}</ContextMenu.Item
      >
    {:else}
      <ContextMenu.Item onSelect={connect}><Plug />Connect</ContextMenu.Item>
    {/if}
    <ContextMenu.Item
      onSelect={() =>
        attempt(async () => {
          const { id, attached, extensions, ...draft } = profile
          await call('databases', 'test', { ...draft, scratch: false })
          app.toast('Connection succeeded', 'success')
        })}><Activity />Test connection</ContextMenu.Item
    >
    {#if !isFile(profile.engine) && profile.authType !== 'entra-default'}<ContextMenu.Item
        onSelect={() => databases.lock(profile)}><Lock />Forget password</ContextMenu.Item
      >{/if}
    {#if connected}
      <ContextMenu.Separator />
      <ContextMenu.Item onSelect={() => attempt(() => session.read())}
        ><Refresh />Refresh</ContextMenu.Item
      >
      {#if can.schemas && !profile.readonly}<ContextMenu.Item onSelect={() => dialog('schema')}
          ><FolderPlus />New schema</ContextMenu.Item
        >{/if}
      {#if schemas.length === 1}<SchemaMenu {profile} row={schemas[0]} inline />{/if}
      {#if can.attachDatabases?.length}<ContextMenu.Item onSelect={() => dialog('attach')}
          ><Layers />Attached databases</ContextMenu.Item
        >{/if}
      {#if can.extensions}<ContextMenu.Item onSelect={() => dialog('extensions')}
          ><Puzzle />Extensions</ContextMenu.Item
        >{/if}
      {#if can.usersManagement}<ContextMenu.Item onSelect={() => tool('users')}
          ><Users />Users</ContextMenu.Item
        >{/if}
      {#if can.processesList}<ContextMenu.Item onSelect={() => tool('processes')}
          ><Gauge />Processes</ContextMenu.Item
        >{/if}
      {#if can.variables}<ContextMenu.Item onSelect={() => tool('variables')}
          ><Sliders />Server variables</ContextMenu.Item
        >{/if}
    {/if}
    <ContextMenu.Separator />
    <ContextMenu.Item onSelect={() => databases.copy(profile.name, 'Copied name')}
      ><Copy />Copy name</ContextMenu.Item
    >
    <ContextMenu.Item onSelect={() => (databases.dialog = { kind: 'connection', profile })}
      ><Pencil />Edit</ContextMenu.Item
    >
    <ContextMenu.Item
      onSelect={() => (databases.dialog = { kind: 'connection', profile, duplicate: true })}
      ><CopyPlus />Duplicate</ContextMenu.Item
    >
    <ContextMenu.Separator />
    <ContextMenu.Item tone="danger" onSelect={() => (databases.dialog = { kind: 'remove', profile })}
      ><Trash />Remove</ContextMenu.Item
    >
  {/snippet}
</TreeRow>

{#if open}
  <div transition:slide class="mb-1">
    {#if saved.length}
      <TreeRow
        depth={1}
        label="Saved queries"
        open={expanded('saved')}
        ontoggle={() => flip('saved')}
        onclick={() => flip('saved')}
      >
        {#snippet icon()}<Bookmark class="size-3.5 text-faint" />{/snippet}
        <span class="truncate text-muted-foreground">Saved queries</span><span
          class="ml-auto text-xs text-faint tabular">{saved.length}</span
        >
        {#snippet menu()}<ContextMenu.Item onSelect={query}><Code />New query</ContextMenu.Item
          >{/snippet}
      </TreeRow>
      {#if expanded('saved')}<div transition:slide>
          <Window items={saved}
            >{#snippet children(entry)}<EntryNode {profile} {entry} depth={2} />{/snippet}</Window
          >
        </div>{/if}
    {/if}
    {#if history.length}
      <TreeRow
        depth={1}
        label="History"
        open={expanded('history')}
        ontoggle={() => flip('history')}
        onclick={() => flip('history')}
      >
        {#snippet icon()}<History class="size-3.5 text-faint" />{/snippet}
        <span class="truncate text-muted-foreground">History</span><span
          class="ml-auto text-xs text-faint tabular">{history.length}</span
        >
        {#snippet menu()}<ContextMenu.Item
            tone="danger"
            onSelect={() => (databases.dialog = { kind: 'clear', profile })}
            ><Trash />Clear history</ContextMenu.Item
          >{/snippet}
      </TreeRow>
      {#if expanded('history')}
        <div transition:slide>
          <Window items={history}
            >{#snippet children(entry)}<EntryNode {profile} {entry} depth={2} />{/snippet}</Window
          >
        </div>
      {/if}
    {/if}

    {#if connecting}<div
        in:fade
        class="flex items-center gap-2 py-2 pl-7 text-xs text-muted-foreground"
      >
        <Spinner />Connecting
      </div>
    {:else if !connected}
      <div in:fade class="flex flex-wrap items-center justify-between gap-2 py-1 pr-2 pl-7 text-xs">
        {#if failure}<p class="break-all text-destructive">{failure}</p>{:else}<span class="text-faint"
            >Disconnected</span
          >{/if}
        <Button variant="secondary" size="xs" onclick={connect}>{failure ? 'Retry' : 'Connect'}</Button>
      </div>
    {:else}
      {#each session.notes as note}<p in:fade class="break-words py-1 pl-7 text-xs text-waiting">
          {note}
        </p>{/each}
      <Window items={schemas}>
        {#snippet children(row)}<SchemaNode
            {profile}
            {row}
            {favorites}
            {star}
            inline={schemas.length === 1}
          />{/snippet}
      </Window>
      {#if system.length}
        <TreeRow
          depth={1}
          label="System schemas"
          open={expanded('system')}
          ontoggle={() => flip('system')}
          onclick={() => flip('system')}
        >
          {#snippet icon()}<Layers class="size-3.5 text-faint" />{/snippet}
          <span class="text-muted-foreground">System schemas</span>
          {#snippet menu()}<ContextMenu.Item onSelect={() => attempt(() => session.read())}
              ><Refresh />Refresh</ContextMenu.Item
            >{/snippet}
        </TreeRow>
        {#if expanded('system')}<div transition:slide>
            <Window items={system}
              >{#snippet children(row)}<SchemaNode
                  {profile}
                  {row}
                  {favorites}
                  {star}
                  inline={false}
                  system
                />{/snippet}</Window
            >
          </div>{/if}
      {/if}
      {#if !schemas.length && !system.length}<p in:fade class="py-1 pl-7 text-xs text-faint">
          No schemas yet
        </p>{/if}
    {/if}
  </div>
{/if}
