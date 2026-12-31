<script lang="ts">
  import type { Component } from 'svelte'
  import Search from '@lucide/svelte/icons/search'
  import Edit from '@lucide/svelte/icons/square-pen'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import Server from '@lucide/svelte/icons/server'
  import Database from '@lucide/svelte/icons/database'
  import Table from '@lucide/svelte/icons/table-2'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import Message from '@lucide/svelte/icons/message-square'
  import Settings from '@lucide/svelte/icons/settings'
  import Command from '@lucide/svelte/icons/command'
  import Folder from '@lucide/svelte/icons/folder'
  import Keyboard from '@lucide/svelte/icons/keyboard'
  import Diff from '@lucide/svelte/icons/file-diff'
  import Files from '@lucide/svelte/icons/files'
  import Terminal from '@lucide/svelte/icons/terminal'
  import { Dialog, Kbd } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { databases } from '$lib/databases/state.svelte'
  import { servers } from '$lib/servers/state.svelte'
  import { actionIds, actions, type Action } from '$lib/settings/shortcuts'
  import { pages } from '$lib/settings/search'
  import { perform } from '../shortcuts'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { app } from '../app.svelte'
  import { age } from '../format'

  type Row = {
    group: string
    icon: Component<any>
    label: string
    detail?: string
    keys?: string
    run: () => unknown
  }
  let query = $state('')
  let index = $state(0)
  let remote = $state<Row[]>([])
  let list = $state<HTMLElement>()

  const icons: Partial<Record<Action, Component<any>>> = {
    newThread: Edit,
    addProject: FolderPlus,
    projects: Folder,
    changes: Diff,
    files: Files,
    terminal: Terminal,
    settings: Settings,
    servers: Server,
    databases: Database,
    threads: Message,
    shortcuts: Keyboard
  }
  /** Shown before anything is typed. */
  const common: Action[] = ['newThread', 'addProject', 'projects', 'changes', 'files', 'terminal']
  const focusing: Action[] = ['compose', 'model', 'effort', 'access', 'rename', 'filter']
  const inThread: string[] = ['This thread', 'Panels']
  const commands: Row[] = actionIds
    .filter((id) => id !== 'palette')
    .map((id) => ({
      group: 'Actions',
      icon: icons[id] ?? Command,
      label: actions[id].label,
      keys: preferences.keys(id),
      run: () => {
        if (inThread.includes(actions[id].group)) app.go('threads')
        // The palette gives its focus back while it closes, which would close a menu opened now.
        if (focusing.includes(id)) setTimeout(() => void perform(id), 200)
        else void perform(id)
      }
    }))
  const settings: Row[] = pages.map((page) => ({
    group: 'Settings',
    icon: Settings,
    label: page.label,
    run: () => (app.settingsPage = page.id)
  }))
  const rows = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (...text: string[]) => words.every((w) => text.join(' ').toLowerCase().includes(w))
    const threads: Row[] = app
      .visible()
      .filter((t) => hit(t.title, app.projectName(t.folder)))
      .slice(0, words.length ? 8 : 6)
      .map((t) => ({
        group: 'Threads',
        icon: Message,
        label: t.title,
        detail: (t.folder ? app.projectName(t.folder) + ' · ' : '') + age(t.updated, app.now),
        run: () => app.open(t.id)
      }))
    const resources: Row[] = app.resources
      .filter((r) => hit(r.name, r.detail, r.environment))
      .slice(0, words.length ? 8 : 5)
      .map((r) => ({
        group: r.kind === 'servers' ? 'Servers' : 'Databases',
        icon: r.kind === 'servers' ? Server : Database,
        label: r.name,
        detail: r.environment === 'production' ? 'production' : r.detail,
        run: () => {
          app.go(r.kind)
          return r.kind === 'servers' ? servers.openServer(r.id) : databases.openConnection(r.id)
        }
      }))
    const projects: Row[] = words.length
      ? app.folders
          .filter((f) => hit(app.projectName(f), 'new thread'))
          .map((f) => ({
            group: 'Projects',
            icon: Edit,
            label: 'New thread in ' + app.projectName(f),
            run: () => app.create(f)
          }))
      : []
    const found = [...commands, ...settings].filter((a) => hit(a.label, a.group))
    return words.length
      ? [...threads, ...resources, ...remote, ...projects, ...found]
      : [...common.map((id) => commands[actionIds.indexOf(id) - 1]), ...threads, ...resources]
  })
  $effect(() => {
    const text = query.trim()
    remote = []
    index = 0
    if (text.length < 2) return
    const timer = setTimeout(async () => {
      const [found, messages] = await Promise.all([
        call('databases', 'search', { text }).catch(() => []),
        call('workspace', 'search', { query: text }).catch(() => ({ items: [] }))
      ])
      if (text !== query.trim()) return
      const name = (id: string) => app.resources.find((r) => r.id === id)?.name ?? ''
      remote = [
        ...found.slice(0, 8).map((r: any) => ({
          group: r.kind === 'saved' || r.kind === 'history' ? 'Queries' : 'Tables',
          icon: r.kind === 'saved' ? Bookmark : r.kind === 'history' ? Database : Table,
          label: r.title ?? r.sql,
          detail: name(r.id),
          run: () => {
            app.go('databases')
            return r.sql
              ? databases.openConnection(r.id, r.sql)
              : databases.openTable(r.id, r.table, r.schema)
          }
        })),
        ...(messages.items ?? messages.results ?? []).slice(0, 6).map((m: any) => ({
          group: 'Messages',
          icon: Message,
          label: (m.excerpt ?? m.snippet ?? m.text ?? m.prompt ?? '').trim(),
          detail: m.title,
          run: () => app.open(m.thread ?? m.id)
        }))
      ]
    }, 140)
    return () => clearTimeout(timer)
  })
  function run(row?: Row) {
    if (!row) return
    app.palette = false
    void row.run()
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      index = (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % (rows.length || 1)
      requestAnimationFrame(() =>
        list?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
      )
    } else if (event.key === 'Enter') {
      event.preventDefault()
      run(rows[index])
    }
  }
</script>

<Dialog
  bare
  title="Search everything"
  close={() => (app.palette = false)}
  class="top-[12vh] h-auto max-h-[min(520px,76dvh)] w-[min(620px,calc(100vw-32px))] translate-y-0"
>
  <label class="flex h-12 shrink-0 items-center gap-3 border-b px-4">
    <Search class="size-4 text-faint" />
    <!-- svelte-ignore a11y_autofocus -->
    <input
      autofocus
      bind:value={query}
      onkeydown={keydown}
      placeholder="Search threads, servers, tables, queries and actions"
      aria-label="Search"
      class="w-full bg-transparent text-base outline-none placeholder:text-faint"
    />
  </label>
  <div bind:this={list} role="listbox" aria-label="Results" class="min-h-0 overflow-y-auto p-1.5">
    {#each rows as row, i (i)}
      {#if row.group !== rows[i - 1]?.group}<p
          transition:slide
          class="px-2.5 pt-2 pb-1 text-xs font-medium text-faint"
        >
          {row.group}
        </p>{/if}
      <button
        role="option"
        aria-selected={i === index}
        class={[
          'flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm',
          i === index && 'bg-accent'
        ]}
        onpointermove={() => (index = i)}
        onclick={() => run(row)}
      >
        <row.icon class="size-4 text-muted-foreground" /><span class="min-w-0 truncate"
          >{row.label}</span
        >
        {#if row.detail}<span
            transition:fade
            class={[
              'ml-auto max-w-56 shrink-0 truncate pl-3 text-xs',
              row.detail === 'production' ? 'text-waiting' : 'text-faint'
            ]}>{row.detail}</span
          >{/if}
        {#if row.keys}<span transition:fade class="ml-auto"><Kbd keys={row.keys} /></span>{/if}
      </button>
    {:else}<p class="p-6 text-center text-sm text-muted-foreground">
        Nothing matches “{query}”.
      </p>{/each}
  </div>
</Dialog>
