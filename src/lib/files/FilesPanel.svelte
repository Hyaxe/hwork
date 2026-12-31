<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import FilePlus from '@lucide/svelte/icons/file-plus-2'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import Mention from '@lucide/svelte/icons/at-sign'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Copy from '@lucide/svelte/icons/copy'
  import Folder from '@lucide/svelte/icons/folder'
  import { Button, ContextMenu, Dialog, Empty, Field, Input, Spinner, Tip } from '$lib/ui'
  import { fade, slide, time } from '$lib/ui/motion'
  import { call, listen } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { mentionPath } from '$lib/git/mention'
  import { repository } from '$lib/git/state.svelte'
  import FileIcon from './FileIcon.svelte'
  import FileView from './FileView.svelte'
  import { project as projectFor, type Node } from './project.svelte'
  import { files } from './state.svelte'

  let { folder, path }: { folder: string; path?: string } = $props()

  const project = $derived(projectFor(folder))
  const repo = $derived(repository(folder))
  let width = $state(440)
  const wide = $derived(width >= 720)
  let query = $state('')
  let results = $state<{ items: Node[]; partial: boolean } | null>(null)
  let index = $state(0)
  let input = $state<HTMLInputElement | null>(null)
  let list = $state<HTMLElement>()
  let line = $state<{ path: string; line: number; at: number }>()

  type Row = Node & { depth: number }
  const rows = $derived.by(() => {
    const out: Row[] = []
    const walk = (parent: string, depth: number) => {
      for (const item of project.folders.get(parent)?.items ?? []) {
        out.push({ ...item, depth })
        if (item.directory && project.expanded.has(item.path)) walk(item.path, depth + 1)
      }
    }
    walk('', 0)
    return out
  })
  /** Git state per path. Folders take the state of what they contain. */
  const marks = $derived.by(() => {
    const out = new Map<string, 'new' | 'changed'>()
    for (const change of repo.status?.changes ?? []) {
      const kind = change.work === '?' || change.index === 'A' ? 'new' : 'changed'
      out.set(change.path, kind)
      const parts = change.path.split('/')
      while (parts.pop() && parts.length) out.set(parts.join('/'), 'changed')
    }
    return out
  })

  onMount(() => {
    if (!project.folders.size) void project.load()
    else void project.refresh()
    if (!repo.status) void repo.refresh()
    void call('files', 'watch', { folder }).catch(() => {})
    const stop = listen((frame) => {
      if (frame.event !== 'files' || frame.folder !== folder) return
      void project.refresh()
      repo.refreshSoon()
    })
    if (path) void project.open(path)
    else if (!files.request) input?.focus()
    return () => {
      stop()
      void call('files', 'unwatch', { folder }).catch(() => {})
    }
  })
  $effect(() => {
    const request = files.request
    if (!request) return
    untrack(() => {
      files.request = null
      query = ''
      line = request.line ? { path: request.path, line: request.line, at: request.at } : undefined
      void project.open(request.path)
    })
  })
  $effect(() => {
    const text = query.trim()
    index = 0
    if (!text) return void (results = null)
    let gone = false
    const timer = setTimeout(async () => {
      try {
        const found = await project.api('search', { query: text })
        if (!gone) results = found
      } catch (error) {
        if (!gone) app.error(error)
      }
    }, 60)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  })

  function open(target: string) {
    line = undefined
    void project.open(target)
  }
  function searchKey(event: KeyboardEvent) {
    const items = results?.items ?? []
    if (event.key === 'Escape' && query) {
      event.stopPropagation()
      query = ''
    } else if (event.key === 'ArrowDown' && !query) {
      event.preventDefault()
      list?.querySelector<HTMLElement>('[data-row]')?.focus()
    } else if (items.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      index = (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
      list?.querySelectorAll('[data-row]')[index]?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && items[index]) {
      event.preventDefault()
      open(items[index].path)
    }
  }
  function treeKey(event: KeyboardEvent, row: Row) {
    const buttons = [...(list?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
    const at = buttons.indexOf(event.currentTarget as HTMLElement)
    const to = (i: number) => buttons[i]?.focus()
    if (event.key === 'ArrowDown') to(at + 1)
    else if (event.key === 'ArrowUp') at ? to(at - 1) : input?.focus()
    else if (event.key === 'ArrowRight' && row.directory)
      project.expanded.has(row.path) ? to(at + 1) : project.toggle(row.path)
    else if (event.key === 'ArrowLeft') {
      if (row.directory && project.expanded.has(row.path)) project.toggle(row.path)
      else to(rows.findIndex((r) => r.path === row.path.split('/').slice(0, -1).join('/')))
    } else if (event.key === 'F2') ask('rename', row)
    else if (event.key === 'Delete') deleting = row
    else return
    event.preventDefault()
  }

  type Ask = { kind: 'file' | 'folder' | 'rename'; path: string; parent: string }
  let asking = $state<Ask | null>(null)
  let name = $state('')
  let problem = $state('')
  let busy = $state(false)
  let deleting = $state<Node | null>(null)
  const parentOf = (value: string) => value.split('/').slice(0, -1).join('/')
  function ask(kind: Ask['kind'], node?: Node) {
    const parent = !node ? '' : kind !== 'rename' && node.directory ? node.path : parentOf(node.path)
    asking = { kind, path: node?.path ?? '', parent }
    name = kind === 'rename' ? node!.name : ''
    problem = ''
  }
  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (!asking || !name.trim() || busy) return
    const target = (asking.parent ? asking.parent + '/' : '') + name.trim().replaceAll('\\', '/')
    busy = true
    problem = ''
    try {
      if (asking.kind === 'rename') {
        if (target !== asking.path) await project.rename(asking.path, target)
      } else await project.create(target, asking.kind === 'folder')
      asking = null
    } catch (error) {
      problem = (error as Error).message
    } finally {
      busy = false
    }
  }
  async function remove() {
    const node = deleting!
    deleting = null
    try {
      await project.remove(node.path)
      app.toast(node.name + ' moved to the Recycle Bin')
    } catch (error) {
      app.error(error)
    }
  }
</script>

{#snippet menu(node: Node)}
  {#if !node.directory}<ContextMenu.Item onSelect={() => open(node.path)}
      ><FileIcon name={node.name} />Open</ContextMenu.Item
    >{/if}
  <ContextMenu.Item onSelect={() => mentionPath(node.path)}><Mention />Mention in chat</ContextMenu.Item
  >
  <ContextMenu.Item
    onSelect={() => navigator.clipboard.writeText(node.path).then(() => app.toast('Path copied'))}
    ><Copy />Copy path</ContextMenu.Item
  >
  <ContextMenu.Separator />
  <ContextMenu.Item onSelect={() => ask('file', node)}><FilePlus />New file</ContextMenu.Item>
  <ContextMenu.Item onSelect={() => ask('folder', node)}><FolderPlus />New folder</ContextMenu.Item>
  <ContextMenu.Separator />
  <ContextMenu.Item onSelect={() => ask('rename', node)}><Pencil />Rename</ContextMenu.Item>
  <ContextMenu.Item tone="danger" onSelect={() => (deleting = node)}><Trash />Delete</ContextMenu.Item>
{/snippet}

{#snippet row(
  node: Node,
  depth: number,
  found: boolean,
  active: boolean,
  key?: (event: KeyboardEvent) => void
)}
  {@const mark = marks.get(node.path)}
  {@const open_ = project.expanded.has(node.path)}
  {@const at = node.path.lastIndexOf('/')}
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <div
          {...props}
          transition:slide={{ duration: found || rows.length > 300 ? 0 : time.quick }}
          class={[
            'group/row flex h-[30px] items-center rounded-md pr-1 transition-colors',
            active ? 'bg-selected' : 'hover:bg-muted'
          ]}
        >
          <button
            data-row
            class="flex h-full min-w-0 grow items-center gap-1.5 rounded-md text-left"
            style:padding-left="{8 + depth * 14}px"
            aria-expanded={node.directory ? open_ : undefined}
            aria-current={!node.directory && project.current === node.path ? 'true' : undefined}
            onkeydown={key}
            title={node.path}
            onclick={() => (node.directory ? project.toggle(node.path) : open(node.path))}
          >
            {#if node.directory}<Chevron
                class={['size-4 text-faint transition-transform duration-120', open_ && 'rotate-90']}
              />{:else}<FileIcon name={node.name} />{/if}
            <span
              class={[
                'truncate',
                mark === 'new'
                  ? 'text-positive'
                  : mark
                    ? 'text-waiting'
                    : node.directory
                      ? 'text-secondary-foreground'
                      : 'text-foreground'
              ]}>{node.name}</span
            >
            {#if found && at > 0}<span
                transition:fade
                class="min-w-0 shrink-[4] truncate text-xs text-faint">{node.path.slice(0, at)}</span
              >{/if}
            {#if mark && !node.directory}<span transition:fade class="sr-only"
                >{mark === 'new' ? 'New in Git' : 'Changed since the last commit'}</span
              >{/if}
          </button>
          {#if project.buffers.get(node.path)?.dirty}<span
              transition:fade
              class="mx-1.5 size-1.5 shrink-0 rounded-full bg-foreground"
              title="Unsaved edits"><span class="sr-only">Unsaved edits</span></span
            >{/if}
          <span class="hidden group-focus-within/row:block group-hover/row:block">
            <Tip text="Mention in chat">
              {#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Mention {node.path} in chat"
                  onclick={() => mentionPath(node.path)}><Mention /></Button
                >{/snippet}
            </Tip>
          </span>
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content>{@render menu(node)}</ContextMenu.Content>
  </ContextMenu.Root>
{/snippet}

<div class="flex min-h-0 min-w-0 grow" bind:clientWidth={width}>
  {#if wide || !project.current}
    <section
      transition:fade
      class={['flex min-h-0 min-w-0 flex-col', wide ? 'w-64 shrink-0 border-r' : 'grow']}
      aria-label="Project files"
    >
      <div class="flex h-10 shrink-0 items-center gap-0.5 border-b pr-1.5 pl-3.5">
        <Search class="size-4 text-faint" />
        <input
          bind:this={input}
          bind:value={query}
          onkeydown={searchKey}
          placeholder="Find a file"
          aria-label="Find a file"
          spellcheck="false"
          class="h-full min-w-0 grow bg-transparent px-1.5 text-sm outline-none placeholder:text-faint"
        />
        {#if query}<Button
            variant="ghost"
            size="icon-sm"
            aria-label="Clear search"
            onclick={() => ((query = ''), input?.focus())}><X /></Button
          >
        {:else}
          <Tip text="New file"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="New file"
                onclick={() => ask('file')}><FilePlus /></Button
              >{/snippet}</Tip
          >
          <Tip text="New folder"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="New folder"
                onclick={() => ask('folder')}><FolderPlus /></Button
              >{/snippet}</Tip
          >
        {/if}
      </div>
      <div bind:this={list} class="min-h-0 grow overflow-y-auto overscroll-contain p-1.5">
        {#if query.trim()}
          {#if !results}<div in:fade class="flex h-16 items-center justify-center"><Spinner /></div>
          {:else}
            {#each results.items as node, i (node.path)}{@render row(node, 0, true, i === index)}{:else}
              <p class="px-3 py-6 text-center text-sm text-muted-foreground">
                No file matches “{query.trim()}”.
              </p>
            {/each}
            {#if results.partial && results.items.length}<p
                transition:slide
                class="px-2.5 py-2 text-xs text-faint"
              >
                Showing the best matches. Type more to narrow them.
              </p>{/if}
          {/if}
        {:else if project.error}
          <Empty icon={Folder} title="Cannot read this folder" text={project.error}
            ><Button size="sm" variant="secondary" onclick={() => project.load()}>Try again</Button
            ></Empty
          >
        {:else}
          {#each rows as node (node.path)}{@render row(
              node,
              node.depth,
              false,
              project.current === node.path,
              (event) => treeKey(event, node)
            )}{:else}
            {#if project.folders.has('')}
              <Empty icon={Folder} title="Empty folder" text="Create a file here or ask the agent to."
                ><Button size="sm" onclick={() => ask('file')}>New file</Button></Empty
              >
            {:else}<div in:fade class="flex h-16 items-center justify-center"><Spinner /></div>{/if}
          {/each}
          {#if project.folders.get('')?.partial}<p
              transition:slide
              class="px-2.5 py-2 text-xs text-faint"
            >
              This folder has more files. Search to find them.
            </p>{/if}
        {/if}
      </div>
    </section>
  {/if}
  {#if project.current}
    <FileView {project} {line} back={wide ? undefined : () => (project.current = '')} />
  {:else if wide}
    <Empty icon={Search} title="Choose a file" text="Its contents open here, ready to edit." />
  {/if}
</div>

{#if asking}
  <Dialog
    title={{ file: 'New file', folder: 'New folder', rename: 'Rename' }[asking.kind]}
    close={() => (asking = null)}
    class="w-[min(400px,calc(100vw-32px))]"
  >
    <form id="file-name" onsubmit={submit}>
      <Field label={asking.parent ? 'Name in ' + asking.parent : 'Name'} error={problem}>
        {#snippet children(id)}<Input
            {id}
            bind:value={name}
            class="font-mono"
            autocomplete="off"
            spellcheck="false"
            placeholder={asking?.kind === 'folder' ? 'components' : 'index.ts'}
          />{/snippet}
      </Field>
    </form>
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (asking = null)}>Cancel</Button>
      <Button type="submit" form="file-name" disabled={!name.trim() || busy}
        >{asking?.kind === 'rename' ? 'Rename' : 'Create'}</Button
      >
    {/snippet}
  </Dialog>
{/if}

{#if deleting}
  {@const drafts = project.drafts(deleting.path)}
  <Dialog
    title="Delete {deleting.name}?"
    description={deleting.directory
      ? 'The folder and everything in it move to the Recycle Bin.'
      : 'It moves to the Recycle Bin.'}
    close={() => (deleting = null)}
    class="w-[min(400px,calc(100vw-32px))]"
  >
    {#if drafts.length}
      <p transition:slide class="text-sm text-waiting" role="alert">
        Unsaved text is not in the Recycle Bin and will be lost:
      </p>
      <ul transition:slide class="mt-1 max-h-32 overflow-y-auto font-mono text-xs leading-5">
        {#each drafts as path (path)}<li class="truncate" title={path}>{path}</li>{/each}
      </ul>
    {/if}
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (deleting = null)}>Cancel</Button>
      <Button variant="destructive" onclick={remove}
        >{drafts.length ? 'Delete and lose edits' : 'Delete'}</Button
      >
    {/snippet}
  </Dialog>
{/if}
