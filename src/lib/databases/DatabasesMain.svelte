<script lang="ts">
  import CopyX from '@lucide/svelte/icons/copy-x'
  import Undo from '@lucide/svelte/icons/undo-2'
  import CopyPlus from '@lucide/svelte/icons/copy-plus'
  import Code from '@lucide/svelte/icons/square-terminal'
  import { onMount, tick } from 'svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import Unplug from '@lucide/svelte/icons/unplug'
  import X from '@lucide/svelte/icons/x'
  import Table from '@lucide/svelte/icons/table-2'
  import Eye from '@lucide/svelte/icons/eye'
  import { Button, ContextMenu, Empty, Kbd, Spinner, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { preferences } from '$lib/settings/preferences.svelte'
  import Dialogs from './Dialogs.svelte'
  import EngineIcon from './EngineIcon.svelte'
  import Home from './Home.svelte'
  import ObjectEditor from './objects/ObjectEditor.svelte'
  import ToolView from './tools/ToolView.svelte'
  import Tasks from './tools/Tasks.svelte'
  import Log from './tools/Log.svelte'
  import QueryView from './QueryView.svelte'
  import TableView from './TableView.svelte'
  import { databases, type Tab } from './state.svelte'

  const unsaved = (item: Tab) =>
    item.kind === 'table' ? item.modified || item.pending > 0 : item.kind !== 'tool' && item.modified
  const tab = $derived(databases.tab)
  const profile = $derived(databases.profile(tab?.connection))
  let query = $state<QueryView>()
  let table = $state<TableView>()
  let strip = $state<HTMLElement>()
  let root = $state<HTMLElement>()
  let dragged = ''

  onMount(() => void databases.start())
  $effect(() => {
    const key = databases.active
    void tick().then(() => strip?.querySelector(`[data-tab="${key}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }))
  })

  const place = (item: Tab) => databases.profile(item.connection)
  /** Titles open on more than one connection also name the connection. */
  const twins = $derived(
    new Set(databases.tabs.filter((t) => databases.tabs.some((o) => o.title === t.title && o.connection !== t.connection)).map((t) => t.title))
  )

  function keydown(event: KeyboardEvent) {
    if (app.area !== 'databases' || app.settingsPage || app.palette || databases.dialog || event.isComposing || event.defaultPrevented) return
    if (document.querySelector('[role=dialog][data-state=open], [role=alertdialog][data-state=open]')) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    const act = (run: () => unknown) => {
      event.preventDefault()
      event.stopPropagation()
      void run()
    }
    if (event.altKey && !mod && !event.shiftKey) {
      if (key === 'c' && tab) return act(() => (query ?? table)?.send())
      if (key === 'r' && tab?.kind === 'table') return act(() => table?.refresh())
      if (key === 'i' && tab?.kind === 'table') return act(() => root?.querySelector<HTMLElement>('[data-add-row]')?.click())
    }
    if (!mod || event.altKey) return
    if (key === '.' && tab) return act(() => databases.cancel(tab))
    if (key === 'enter' && tab?.kind === 'query') return act(() => databases.run(tab, { all: event.shiftKey }))
    if (key === 's' && tab)
      return act(() => {
        if (tab.kind === 'query') {
          if (tab.outcome?.grid?.pending) return (databases.dialog = { kind: 'review', tab: tab.outcome.grid })
          return databases.store(tab)
        }
        if (tab.kind === 'object' || (tab.kind === 'table' && tab.view === 'structure'))
          return root?.querySelector<HTMLButtonElement>('[data-save-object]')?.click()
        if (tab.kind === 'table' && tab.pending) databases.dialog = { kind: 'review', tab }
      })
    if (key === 'f' && !event.shiftKey) {
      if (tab?.kind === 'table') return act(() => table?.filter())
      const find = root?.querySelector<HTMLInputElement>('[data-find-rows]')
      if (find && !(event.target as HTMLElement).closest('.cm-editor')) return act(() => find.focus())
    }
  }
</script>

<svelte:window onkeydowncapture={keydown} />

<section bind:this={root} class="flex min-h-0 min-w-0 grow flex-col" aria-label="Databases">
  <header class="flex h-11 shrink-0 items-center gap-1 border-b px-2">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={strip}
      role="tablist"
      tabindex="-1"
      aria-label="Open tabs"
      class="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      onwheel={(e) => {
        if (strip && e.deltaY) strip.scrollLeft += e.deltaY
      }}
    >
      {#each databases.tabs as item (item.key)}
        {const on = $derived(item.key === databases.active)}
        {const owner = $derived(place(item))}
        <div class="shrink-0" animate:flip transition:slide={{ axis: 'x' }}>
        <ContextMenu.Root>
          <ContextMenu.Trigger>
            {#snippet child({ props })}
              <div
                {...props}
                data-tab={item.key}
                draggable="true"
                class={[
                  'group relative flex h-8 max-w-52 min-w-24 shrink-0 items-center rounded-md text-xs transition-colors',
                  on ? 'bg-selected text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                ]}
                ondragstart={() => (dragged = item.key)}
                ondragover={(e) => dragged && e.preventDefault()}
                ondrop={(e) => {
                  if (!dragged) return
                  e.preventDefault()
                  databases.move(dragged, item.key)
                  dragged = ''
                }}
                ondragend={() => (dragged = '')}
                onauxclick={(e) => e.button === 1 && databases.close(item.key)}
              >
                <button
                  role="tab"
                  aria-selected={on}
                  class="flex h-full min-w-0 grow items-center gap-1.5 rounded-md pr-7 pl-2.5"
                  title={item.title + ' on ' + (owner?.name ?? '') + (owner?.environment === 'production' ? ' (production)' : '')}
                  onclick={() => databases.select(item.key)}
                >
                  {#if (item.kind === 'query' && item.running) || (item.kind === 'table' && item.loading === 'first')}<Spinner />
                  {:else if item.kind === 'table'}{#if databases.info(item)?.kind === 'view'}<Eye class="size-3.5" />{:else}<Table class="size-3.5" />{/if}
                  {:else if owner}<EngineIcon engine={owner.engine} class="size-3.5" />{/if}
                  <span class="truncate">{item.title}</span>
                  {#if twins.has(item.title)}<span transition:fade class="min-w-0 shrink-[4] truncate text-faint">{owner?.name}</span>{/if}
                </button>
                {#if unsaved(item)}
                  <span transition:fade
                    class={['absolute right-2.5 size-1.5 rounded-full group-hover:hidden', item.kind === 'table' ? 'bg-waiting' : 'bg-muted-foreground']}
                    role="img"
                    aria-label="Unsaved changes"
                  ></span>
                {/if}
                <button
                  tabindex="-1"
                  aria-label="Close {item.title}"
                  title="Close (Alt W)"
                  class={[
                    'absolute right-1 grid size-6 place-items-center rounded-sm text-faint hover:bg-accent hover:text-foreground',
                    on && !unsaved(item) ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                  ]}
                  onclick={() => databases.close(item.key)}><X class="size-3.5" /></button
                >
              </div>
            {/snippet}
          </ContextMenu.Trigger>
          <ContextMenu.Content>
            <ContextMenu.Item onSelect={() => databases.close(item.key)}><X />Close<span class="ml-auto pl-6"><Kbd keys={preferences.keys('closeTab')} /></span></ContextMenu.Item>
            <ContextMenu.Item disabled={databases.tabs.length < 2} onSelect={() => databases.closeOthers(item.key)}><CopyX />Close others</ContextMenu.Item>
            <ContextMenu.Item onSelect={() => databases.reopen()}><Undo />Reopen closed tab<span class="ml-auto pl-6"><Kbd keys={preferences.keys('reopenTab')} /></span></ContextMenu.Item>
            <ContextMenu.Separator />
            {#if item.kind === 'query'}
              <ContextMenu.Item onSelect={() => databases.newQuery(item.connection, item.sql)}><CopyPlus />Duplicate</ContextMenu.Item>
            {/if}
            <ContextMenu.Item onSelect={() => databases.newQuery(item.connection)}><Code />New query on {owner?.name}</ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Root>
        </div>
      {/each}
    </div>
    <Tasks />
    <Log connection={profile?.id ?? ''} />
    {#if databases.profiles.length}
      <Tip text="New query" keys={preferences.keys('newTab')}>
        {#snippet children({ props })}<Button {...props} variant="ghost" size="icon-sm" aria-label="New query" onclick={() => databases.newQuery()}
            ><Plus /></Button
          >{/snippet}
      </Tip>
    {/if}
  </header>
  <div class="flex min-h-0 grow flex-col">
    {#if tab && profile}
      {#key tab.key}
        {#if tab.kind === 'query'}<QueryView bind:this={query} {tab} {profile} />
        {:else if tab.kind === 'table'}<TableView bind:this={table} {tab} {profile} />
        {:else if tab.kind === 'object'}<ObjectEditor {tab} {profile} />
        {:else}<ToolView {tab} {profile} />{/if}
      {/key}
    {:else if tab && databases.loaded && !databases.failure}
      <Empty icon={Unplug} title="This connection is gone" text="{tab.title} belonged to a connection that was removed.">
        <Button size="sm" variant="secondary" onclick={() => databases.close(tab.key, true)}>Close tab</Button>
      </Empty>
    {:else}
      <Home />
    {/if}
  </div>
</section>
<Dialogs />
