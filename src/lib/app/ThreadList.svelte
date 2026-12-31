<script lang="ts">
  import { fade, flip, slide, time } from '$lib/ui/motion'
  import { preferences } from '$lib/settings/preferences.svelte'
  import Edit from '@lucide/svelte/icons/square-pen'
  import Folder from '@lucide/svelte/icons/folder'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import Filter from '@lucide/svelte/icons/list-filter'
  import Search from '@lucide/svelte/icons/search'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Pin from '@lucide/svelte/icons/pin'
  import PinOff from '@lucide/svelte/icons/pin-off'
  import Check from '@lucide/svelte/icons/check'
  import Undo from '@lucide/svelte/icons/undo-2'
  import Archive from '@lucide/svelte/icons/archive'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Server from '@lucide/svelte/icons/server'
  import Bot from '@lucide/svelte/icons/bot'
  import X from '@lucide/svelte/icons/x'
  import Messages from '@lucide/svelte/icons/messages-square'
  import { Button, ContextMenu, Empty, Kbd, Spinner, Tip } from '$lib/ui'
  import { app } from './app.svelte'
  import { age, providerMarks, providerNames } from './format'
  import ProjectMark from './ProjectMark.svelte'
  import type { ThreadRow } from './types'

  let filter = $state('')
  let project = $state<string | null>(null)
  let more = $state(40)
  const memory = 'hwork.threads.collapsed'
  let collapsed = $state<Record<string, boolean>>(remembered())
  let list = $state<HTMLElement>()

  function remembered(): Record<string, boolean> {
    try {
      return { Settled: true, ...JSON.parse(localStorage.getItem(memory) ?? '{}') }
    } catch {
      return { Settled: true }
    }
  }
  function toggle(name: string) {
    collapsed[name] = !collapsed[name]
    try {
      localStorage.setItem(memory, JSON.stringify(collapsed))
    } catch {
      return
    }
  }

  const serverOf = (row: ThreadRow) =>
    row.server ? app.resources.find((r) => r.kind === 'servers' && r.id === row.server) : undefined
  /** Where a thread works: a project, a server or neither. */
  const place = (row: ThreadRow) =>
    row.folder ? app.projectName(row.folder) : (serverOf(row)?.name ?? 'Scratch')
  const matches = $derived.by(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
    return app
      .visible()
      .filter(
        (row) =>
          (project === null || row.folder === project) &&
          words.every((word) => (place(row) + ' ' + row.title).toLowerCase().includes(word))
      )
  })
  const groups = $derived.by(() => {
    const busy = (r: ThreadRow) => ['working', 'waiting'].includes(app.statusOf(r))
    return [
      { name: 'Working', rows: matches.filter(busy), tall: true },
      { name: 'Pinned', rows: matches.filter((r) => !busy(r) && r.pinned), tall: true },
      { name: 'Open', rows: matches.filter((r) => !busy(r) && !r.pinned && !r.settled), tall: true }
    ].filter((g) => g.rows.length)
  })
  /** Docked below the list with a scroll of its own, so opening it never pushes the open threads away. */
  const settled = $derived({
    name: 'Settled',
    rows: matches.filter(
      (r) => !r.pinned && r.settled && !['working', 'waiting'].includes(app.statusOf(r))
    ),
    tall: false
  })
  const searching = $derived(!!filter || project !== null)
  /** A filter looks inside closed groups too. */
  const shut = (name: string) => !!collapsed[name] && !searching

  type Group = { name: string; rows: ThreadRow[]; tall: boolean }

  function step(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const rows = [...(list?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
    const index = rows.indexOf(document.activeElement as HTMLElement)
    const next = rows[index + (event.key === 'ArrowDown' ? 1 : -1)]
    if (next) {
      event.preventDefault()
      next.focus()
    }
  }
  async function rename(row: ThreadRow, title: string) {
    app.renaming = ''
    if (!title.trim() || title === row.title) return
    row.title = title.trim()
    if (app.thread?.id === row.id) app.thread.title = title.trim()
    await app.act('rename', { title }, row.id)
  }
</script>

<div class="flex shrink-0 items-center gap-1 px-2 pb-2">
  <label
    class="flex h-8 min-w-0 grow items-center gap-2 rounded-md px-2 text-muted-foreground transition-colors focus-within:bg-muted hover:bg-muted"
  >
    <Search class="size-4" />
    <input
      bind:value={filter}
      placeholder={project === null ? 'Filter threads' : app.projectName(project) || 'Scratch'}
      aria-label="Filter threads"
      class="w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
      onkeydown={(e) => {
        if (e.key === 'Escape') {
          filter = ''
          project = null
        }
        if (e.key === 'Enter' && matches[0]) void app.open(matches[0].id)
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          list?.querySelector<HTMLElement>('[data-row]')?.focus()
        }
      }}
    />
    {#if filter || project !== null}<button
        transition:fade
        aria-label="Clear filter"
        class="text-faint hover:text-foreground"
        onclick={() => {
          filter = ''
          project = null
        }}><X class="size-3.5" /></button
      >{/if}
  </label>
  <Tip text="Add project" keys={preferences.keys('addProject')}>
    {#snippet children({ props })}<Button
        {...props}
        variant="ghost"
        size="icon"
        aria-label="Add project"
        onclick={() => app.addProject()}><FolderPlus /></Button
      >{/snippet}
  </Tip>
  <Tip text="New thread" keys={preferences.keys('newThread')}>
    {#snippet children({ props })}<Button
        {...props}
        variant="ghost"
        size="icon"
        aria-label="New thread"
        onclick={() => app.create()}><Edit /></Button
      >{/snippet}
  </Tip>
</div>

{#snippet header(group: Group)}
  <button
    class="flex h-7 w-full shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:text-foreground"
    aria-expanded={!shut(group.name)}
    onclick={() => toggle(group.name)}
  >
    {group.name}<span class="ml-auto text-faint tabular">{group.rows.length}</span><Chevron
      class={['size-3.5 text-faint transition-transform', shut(group.name) && '-rotate-90']}
    />
  </button>
{/snippet}

{#snippet mark(row: ThreadRow)}
  {#if serverOf(row)}<Server class="size-3.5 shrink-0 text-muted-foreground" />{:else}<ProjectMark
      folder={row.folder}
      size={14}
    />{/if}
{/snippet}

{#snippet rows(group: Group)}
  {#each group.tall ? group.rows : group.rows.slice(0, more) as row (row.id)}
    {@const current = row.id === app.selected || row.id === app.owner?.id}
    {@const status = app.statusOf(row)}
    {@const agents = app
      .children(row.id)
      .filter((r) => ['working', 'waiting'].includes(r.status)).length}
    <div animate:flip transition:slide={{ duration: filter || project !== null ? 0 : time.base }}>
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          {#snippet child({ props })}
            <div
              {...props}
              data-row
              data-thread={row.id}
              role="button"
              tabindex="0"
              aria-current={current ? 'true' : undefined}
              class={[
                'group relative block w-full rounded-md px-2 text-left transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
                group.tall ? 'mb-0.5 py-1.5' : 'py-0',
                current ? 'bg-selected' : 'hover:bg-muted'
              ]}
              onclick={() => app.open(row.id)}
              ondblclick={() => (app.renaming = row.id)}
              onkeydown={(e) => {
                if (e.target !== e.currentTarget) return
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  void app.open(row.id)
                }
                if (e.key === 'F2') {
                  e.preventDefault()
                  app.renaming = row.id
                }
              }}
            >
              {#if group.tall}
                <span
                  transition:fade
                  class="flex h-[18px] items-center gap-1.5 text-xs text-muted-foreground"
                >
                  {@render mark(row)}
                  <span class="truncate">{place(row)}</span>
                  <span
                    class="ml-auto flex shrink-0 items-center gap-1.5 tabular group-hover:opacity-0 group-focus-within:opacity-0"
                  >
                    {#if agents && (status === 'working' || status === 'waiting')}<span
                        transition:fade
                        class="flex items-center gap-0.5 text-faint"
                        title="Subagents running"><Bot class="size-3" />{agents}</span
                      >{/if}
                    {#if status === 'working'}<Spinner class="size-3" /><span
                        in:fade
                        class="font-medium text-working">Working</span
                      >
                    {:else if status === 'waiting'}<span in:fade class="font-medium text-waiting"
                        >Needs you</span
                      >
                    {:else if status === 'failed'}<span in:fade class="font-medium text-destructive"
                        >Failed</span
                      >
                    {:else if row.stage === 'draft'}<span in:fade class="font-medium text-draft"
                        >Draft</span
                      >
                    {:else}{age(row.updated, app.now)}{/if}
                  </span>
                </span>
              {/if}
              <span class={['flex items-center gap-2', group.tall ? 'h-[22px]' : 'h-[30px]']}>
                {#if !group.tall}{@render mark(row)}{/if}
                {#if app.renaming === row.id}
                  <input
                    in:fade
                    {@attach (node) => node.focus()}
                    value={row.title}
                    aria-label="Thread title"
                    maxlength="120"
                    class="w-full rounded-sm bg-well px-1 text-sm outline-none"
                    onclick={(e) => e.stopPropagation()}
                    onfocus={(e) => e.currentTarget.select()}
                    onblur={(e) => app.renaming === row.id && rename(row, e.currentTarget.value)}
                    onkeydown={(e) => {
                      if (e.key === 'Enter') rename(row, e.currentTarget.value)
                      if (e.key === 'Escape') app.renaming = ''
                    }}
                  />
                {:else}
                  <span
                    in:fade
                    class={[
                      'min-w-0 grow truncate',
                      'text-sm',
                      current || row.unread
                        ? 'font-medium text-foreground'
                        : group.tall
                          ? 'text-secondary-foreground'
                          : 'text-muted-foreground'
                    ]}>{row.title}</span
                  >
                  {#if row.unread && !current}<span
                      transition:fade
                      class="size-1.5 shrink-0 rounded-full bg-working"
                      aria-label="New reply"
                    ></span>{/if}
                  {#if group.tall}<img
                      in:fade
                      src={providerMarks[row.provider]}
                      alt={providerNames[row.provider]}
                      class="size-3.5 shrink-0 object-contain opacity-70"
                    />{:else}<span
                      in:fade
                      class="shrink-0 text-xs text-faint tabular group-hover:opacity-0"
                      >{age(row.updated, app.now)}</span
                    >{/if}
                {/if}
              </span>
              {#if status !== 'working' && status !== 'waiting' && app.renaming !== row.id}
                <span
                  transition:fade
                  class={[
                    'absolute right-1.5 flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                    group.tall ? 'top-1' : 'top-0.5'
                  ]}
                >
                  <button
                    class="grid size-6 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                    aria-label={row.settled ? 'Reopen thread' : 'Settle thread'}
                    title={row.settled ? 'Reopen' : 'Settle'}
                    onclick={(e) => {
                      e.stopPropagation()
                      const value = !row.settled
                      row.settled = value
                      void app.act('settle', { value }, row.id)
                    }}
                    >{#if row.settled}<Undo class="size-3.5" />{:else}<Check
                        class="size-3.5"
                      />{/if}</button
                  >
                </span>
              {/if}
            </div>
          {/snippet}
        </ContextMenu.Trigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => app.act('pin', { value: !row.pinned }, row.id)}
            >{#if row.pinned}<PinOff />Unpin{:else}<Pin />Pin{/if}{#if current}<Kbd
                keys={preferences.keys('pin')}
              />{/if}</ContextMenu.Item
          >
          <ContextMenu.Item onSelect={() => app.act('settle', { value: !row.settled }, row.id)}
            >{#if row.settled}<Undo />Reopen{:else}<Check />Settle{/if}{#if current}<Kbd
                keys={preferences.keys('settle')}
              />{/if}</ContextMenu.Item
          >
          <ContextMenu.Item onSelect={() => setTimeout(() => (app.renaming = row.id), 60)}
            ><Pencil />Rename<Kbd keys="F2" /></ContextMenu.Item
          >
          <ContextMenu.Separator />
          <ContextMenu.Item onSelect={() => app.create(row.folder)}
            ><Edit />New thread in {row.folder
              ? app.projectName(row.folder)
              : 'Scratch'}</ContextMenu.Item
          >
          <ContextMenu.Item onSelect={() => (project = row.folder)}
            ><Search />Show only this project</ContextMenu.Item
          >
          {#if row.folder}<ContextMenu.Item
              onSelect={() => {
                app.editingProject = row.folder
                app.settingsPage = 'projects'
              }}><Folder />Project settings</ContextMenu.Item
            >{/if}
          <ContextMenu.Separator />
          <ContextMenu.Item onSelect={() => app.archive(row)}
            ><Archive />Archive{#if current}<Kbd
                keys={preferences.keys('archive')}
              />{/if}</ContextMenu.Item
          >
        </ContextMenu.Content>
      </ContextMenu.Root>
    </div>
  {/each}
  {#if !group.tall && group.rows.length > more}
    <button
      transition:fade
      class="h-7 w-full rounded-md px-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
      onclick={() => (more += 60)}>Show {Math.min(60, group.rows.length - more)} more</button
    >
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={list} class="flex min-h-0 grow flex-col" onkeydown={step}>
  <div class="min-h-0 grow overflow-y-auto px-2 pb-3">
    {#each groups as group (group.name)}
      <div class="mt-2 first:mt-0">
        {@render header(group)}
        {#if !shut(group.name)}<div transition:slide>{@render rows(group)}</div>{/if}
      </div>
    {/each}
    {#if !matches.length}
      <Empty
        icon={Messages}
        title={filter ? 'No threads match' : 'No threads yet'}
        text={filter ? 'Search message text with Ctrl K.' : undefined}
      >
        {#if !filter}<Button size="sm" variant="secondary" onclick={() => app.create('')}
            >New thread</Button
          >{/if}
      </Empty>
    {/if}
  </div>
  {#if settled.rows.length}
    <div
      transition:slide
      class="flex max-h-1/2 shrink-0 flex-col border-t px-2 py-1"
      data-group="settled"
    >
      {@render header(settled)}
      {#if !shut('Settled')}
        <div transition:slide class="-mr-2 min-h-0 overflow-y-auto pr-2">{@render rows(settled)}</div>
      {/if}
    </div>
  {/if}
</div>
