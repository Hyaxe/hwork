<script lang="ts">
  import { untrack } from 'svelte'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import Check from '@lucide/svelte/icons/check'
  import Copy from '@lucide/svelte/icons/copy'
  import Download from '@lucide/svelte/icons/download'
  import FileIcon from '@lucide/svelte/icons/file'
  import FileText from '@lucide/svelte/icons/file-text'
  import Folder from '@lucide/svelte/icons/folder'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import House from '@lucide/svelte/icons/house'
  import More from '@lucide/svelte/icons/ellipsis'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Reload from '@lucide/svelte/icons/rotate-cw'
  import Terminal from '@lucide/svelte/icons/square-terminal'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Upload from '@lucide/svelte/icons/upload'
  import { app } from '$lib/app/app.svelte'
  import { Button, ContextMenu, DropdownMenu, Empty, Spinner, Tip } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { bytes, join, parent, quote } from './address'
  import Link from './Link.svelte'
  import { hasShell } from './protocols'
  import { servers } from './state.svelte'
  import type { Entry, Server } from './types'

  let { server }: { server: Server } = $props()
  const browser = $derived(servers.browser(server.id))
  let sort = $state<{ by: 'name' | 'size' | 'modified'; down: boolean }>({ by: 'name', down: false })
  let typing = $state(false)
  let pathText = $state('')
  /** The row being renamed, or an empty string for a new folder. */
  let naming = $state<string | null>(null)
  let name = $state('')
  let over = $state(false)
  let target = $state<Entry | null>(null)
  let list = $state<HTMLElement>()

  const dated = $derived(browser.entries.some((entry) => entry.modified))
  const rows = $derived.by(() => {
    const direction = sort.down ? -1 : 1
    return browser.entries
      .filter((entry) => servers.hiddenFiles || !entry.name.startsWith('.'))
      .sort(
        (a, b) =>
          Number(b.folder) - Number(a.folder) ||
          (sort.by === 'name' ? 0 : ((a[sort.by] ?? 0) - (b[sort.by] ?? 0)) * direction) ||
          a.name.localeCompare(b.name, undefined, { numeric: true }) *
            (sort.by === 'name' ? direction : 1)
      )
  })
  const concealed = $derived(browser.entries.length - rows.length)
  const crumbs = $derived(
    browser.path
      .split('/')
      .filter(Boolean)
      .map((part, index, all) => ({ part, path: '/' + all.slice(0, index + 1).join('/') }))
  )
  const picked = $derived(rows.find((entry) => entry.name === browser.selected))

  $effect(() => {
    if (server.connected && server.sessionId)
      untrack(async () => {
        const current = browser
        if (!(await current.open()) && current.path) await current.open('')
      })
  })
  $effect(() => {
    const folder =
      servers.follow && servers.shell?.server === server.id ? servers.shell.core.folder : ''
    if (folder && server.connected) untrack(() => void browser.follow(folder))
  })

  const at = (entry: Entry) => join(browser.path, entry.name)
  function open(entry: Entry) {
    if (entry.symlink) return app.toast('Symbolic links cannot be opened here.', 'info')
    if (entry.folder) void browser.open(at(entry))
    else servers.edit(server.id, at(entry))
  }
  function begin(entry: Entry | null) {
    naming = entry?.name ?? ''
    name = entry?.name ?? 'new-folder'
  }
  function nameField(input: HTMLInputElement) {
    untrack(() => {
      input.focus()
      const dot = name.lastIndexOf('.')
      input.setSelectionRange(0, naming && dot > 0 ? dot : name.length)
      input.scrollIntoView({ block: 'nearest' })
    })
  }
  async function finish(keep: boolean) {
    const old = naming
    const next = name.trim()
    naming = null
    if (!keep || old === null || !next || next === old) return
    if (next.includes('/') || next === '.' || next === '..')
      return app.toast('A name cannot contain a slash.', 'error')
    if (browser.entries.some((entry) => entry.name === next))
      return app.toast(`${next} already exists here.`, 'error')
    const path = join(browser.path, next)
    if (!old) return void browser.change('New folder', () => browser.request('mkdir', { path }), next)
    const from = join(browser.path, old)
    const [files, id] = [browser, server.id]
    if (await files.change('Rename', () => files.request('rename', { path: from, to: path }), next))
      servers.moved(id, from, path)
  }
  async function remove(entry: Entry) {
    const path = at(entry)
    const [files, id] = [browser, server.id]
    if (await files.change('Delete', () => files.request('delete', { path })))
      servers.moved(id, path, null)
  }
  async function download(entry: Entry) {
    if (
      await browser.change(
        'Download',
        () => browser.request('download', { path: at(entry) }),
        entry.name
      )
    )
      app.toast(`${entry.name} downloaded.`, 'success')
  }
  function upload(folder = browser.path, files = browser) {
    void files.change('Upload', () => files.request('upload', { path: folder }))
  }
  async function drop(event: DragEvent) {
    event.preventDefault()
    over = false
    // The pane can move to another server or folder while this waits, but the files must not.
    const [files, folder] = [browser, browser.path]
    if (files.busy) return app.toast('Wait for the current transfer to finish.', 'info')
    for (const file of Array.from(event.dataTransfer?.files ?? [])) {
      if (file.size > 4 * 1024 * 1024) {
        app.toast(`${file.name} exceeds the 4 MiB drop limit. Upload accepts up to 64 MiB.`, 'info', {
          label: 'Upload',
          run: () => upload(folder, files)
        })
        continue
      }
      if (files.path !== folder)
        return app.toast(`Upload stopped at ${file.name} because another folder was opened.`, 'info')
      await files.change(
        'Upload',
        async () => {
          const bytes = new Uint8Array(await file.arrayBuffer())
          let binary = ''
          for (let offset = 0; offset < bytes.length; offset += 32768)
            binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768))
          return files.request('upload', { path: folder, name: file.name, data: btoa(binary) })
        },
        file.name
      )
    }
  }
  function order(by: typeof sort.by) {
    sort = { by, down: sort.by === by ? !sort.down : by !== 'name' }
  }
  function keys(event: KeyboardEvent) {
    if (naming !== null || (event.target as HTMLElement).tagName === 'INPUT') return
    const index = rows.findIndex((entry) => entry.name === browser.selected)
    const go = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (go !== undefined) {
      event.preventDefault()
      const next = rows[Math.max(0, Math.min(rows.length - 1, go))]
      if (!next) return
      browser.selected = next.name
      list
        ?.querySelector(`[data-entry="${CSS.escape(next.name)}"]`)
        ?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Backspace') {
      if (browser.path !== '/') up()
    } else if (picked && event.key === 'Enter') open(picked)
    else if (picked && event.key === 'F2') begin(picked)
    else if (picked && event.key === 'Delete') void remove(picked)
    else return
    event.preventDefault()
  }
  function up() {
    void browser.open(parent(browser.path), browser.path.split('/').at(-1))
  }
  function tail(node: HTMLElement) {
    void browser.path
    node.scrollLeft = node.scrollWidth
  }
  const day = (value?: number) =>
    value
      ? new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short', year: '2-digit' })
      : ''
</script>

{#snippet head(by: typeof sort.by, label: string, className: string)}
  <button
    class={[
      'flex h-full items-center gap-0.5 outline-none hover:text-foreground focus-visible:text-foreground',
      className
    ]}
    onclick={() => order(by)}
    aria-label="Sort by {label.toLowerCase()}"
  >
    {label}{#if sort.by === by}<Chevron class="size-3 {sort.down ? 'rotate-90' : '-rotate-90'}" />{/if}
  </button>
{/snippet}
{#snippet editName(folder: boolean)}
  <form
    class="flex h-7 items-center gap-2 px-2"
    onsubmit={(event) => {
      event.preventDefault()
      void finish(true)
    }}
  >
    {#if folder}<Folder class="size-4 text-muted-foreground" />{:else}<FileText
        class="size-4 text-faint"
      />{/if}
    <input
      class="h-6 min-w-0 grow rounded-sm bg-muted px-1.5 text-sm shadow-[inset_0_0_0_1px_var(--ring)] outline-none"
      aria-label={naming ? 'New name' : 'Folder name'}
      spellcheck="false"
      bind:value={name}
      {@attach nameField}
      onblur={() => void finish(!!naming)}
      onkeydown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') void finish(false)
      }}
    />
  </form>
{/snippet}

{#if !server.connected && servers.links.has(server.id)}
  <div in:fade class="m-auto max-w-md p-6"><Link {server} /></div>
{:else if !server.connected && !hasShell(server)}
  <Empty icon={Folder} title="Files" text="Connect to {server.name} to browse its files.">
    <Button onclick={() => void servers.link(server.id)}>Connect</Button>
  </Empty>
{:else if !server.connected}
  <Empty
    icon={Folder}
    title="Files"
    text={servers.connecting(server.id)
      ? 'Files appear here once connected.'
      : `Connect to ${server.name} to browse its files.`}
  />
{:else}
  <div in:fade class="flex h-9 shrink-0 items-center gap-0.5 border-b pr-1.5 pl-1.5">
    {#if typing}
      <form
        in:fade
        class="flex min-w-0 grow"
        onsubmit={(event) => {
          event.preventDefault()
          typing = false
          void browser.open(pathText.trim())
        }}
      >
        <!-- svelte-ignore a11y_autofocus -->
        <input
          autofocus
          class="h-7 min-w-0 grow rounded-md bg-muted px-2 font-mono text-xs shadow-[inset_0_0_0_1px_var(--ring)] outline-none"
          aria-label="Remote path"
          spellcheck="false"
          bind:value={pathText}
          onfocus={(event) => event.currentTarget.select()}
          onblur={() => (typing = false)}
          onkeydown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') typing = false
          }}
        />
      </form>
    {:else}
      <Tip text="Parent folder"
        >{#snippet children({ props })}<Button
            {...props}
            variant="ghost"
            size="icon-xs"
            aria-label="Parent folder"
            disabled={browser.path === '/' || !browser.path}
            onclick={up}><ArrowUp /></Button
          >{/snippet}</Tip
      >
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div
        in:fade
        class="flex h-7 min-w-0 grow cursor-text items-center overflow-x-auto rounded-md px-0.5 font-mono text-xs text-muted-foreground [scrollbar-width:none]"
        title="Click empty space to type a path"
        {@attach tail}
        onclick={(event) => {
          if (event.target !== event.currentTarget) return
          pathText = browser.path
          typing = true
        }}
      >
        <button
          class="rounded-sm px-1 py-0.5 hover:bg-accent hover:text-foreground"
          onclick={() => void browser.open('/')}>/</button
        >
        {#each crumbs as crumb, index (crumb.path)}
          {#if index}<span transition:fade class="text-faint">/</span>{/if}
          <button
            class={[
              'rounded-sm px-1 py-0.5 whitespace-nowrap hover:bg-accent hover:text-foreground',
              index === crumbs.length - 1 && 'text-foreground'
            ]}
            onclick={() => void browser.open(crumb.path)}>{crumb.part}</button
          >
        {/each}
      </div>
    {/if}
    {#if browser.progress}<span transition:fade class="text-xs" role="status">{browser.progress}</span
      >{/if}
    {#if browser.busy || (browser.loading && browser.loaded)}<Spinner class="mx-1" />{/if}
    <Tip text="Upload"
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-xs"
          aria-label="Upload"
          disabled={!!browser.busy || !browser.loaded}
          onclick={() => upload()}><Upload /></Button
        >{/snippet}</Tip
    >
    <Tip text="New folder"
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-xs"
          aria-label="New folder"
          disabled={!!browser.busy || !browser.loaded}
          onclick={() => begin(null)}><FolderPlus /></Button
        >{/snippet}</Tip
    >
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}<Button
            {...props}
            variant="ghost"
            size="icon-xs"
            aria-label="More file actions"><More /></Button
          >{/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-60">
        <DropdownMenu.Item onSelect={() => void browser.open()}><Reload />Refresh</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => void browser.open('')}
          ><House />Home folder</DropdownMenu.Item
        >
        {#if hasShell(server)}
          <DropdownMenu.Item
            disabled={servers.shell?.phase !== 'live'}
            onSelect={() => void servers.run(server.id, 'cd ' + quote(browser.path))}
            ><Terminal />Type cd to this folder</DropdownMenu.Item
          >
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            onSelect={() => {
              servers.follow = !servers.follow
              servers.remember()
            }}
          >
            {#if servers.follow}<Check class="text-foreground!" />{:else}<span in:fade class="size-4"
              ></span>{/if}Follow the terminal’s folder
          </DropdownMenu.Item>
        {/if}
        <DropdownMenu.Item
          onSelect={() => {
            servers.hiddenFiles = !servers.hiddenFiles
            servers.remember()
          }}
        >
          {#if servers.hiddenFiles}<Check class="text-foreground!" />{:else}<span in:fade class="size-4"
            ></span>{/if}Show hidden files
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>

  <div in:fade class="flex h-7 shrink-0 items-center gap-3 border-b px-4 text-xs text-muted-foreground">
    {@render head('name', 'Name', 'min-w-0 grow')}
    {#if dated}{@render head('modified', 'Modified', 'w-20 justify-end')}{/if}
    {@render head('size', 'Size', 'w-14 justify-end')}
  </div>

  <ContextMenu.Root>
    <ContextMenu.Trigger class="relative flex min-h-0 grow flex-col">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        bind:this={list}
        class="min-h-0 grow overflow-y-auto p-2 outline-none"
        role="listbox"
        aria-label="Remote files"
        tabindex="0"
        onkeydown={keys}
        oncontextmenucapture={(event) => {
          const key = (event.target as HTMLElement).closest<HTMLElement>('[data-entry]')?.dataset.entry
          target = browser.entries.find((entry) => entry.name === key) ?? null
          if (target) browser.selected = target.name
        }}
        ondragover={(event) => {
          if (!event.dataTransfer?.types.includes('Files')) return
          event.preventDefault()
          over = true
        }}
        ondragleave={(event) => {
          if (!list?.contains(event.relatedTarget as Node)) over = false
        }}
        ondrop={drop}
      >
        {#if browser.error}
          <div in:fade class="px-2 py-2 text-sm">
            <p>Could not open this folder.</p>
            <p class="text-muted-foreground">{browser.error}</p>
            <div class="mt-3 flex gap-2">
              <Button size="sm" variant="secondary" onclick={() => void browser.open()}
                >Try again</Button
              >
              <Button size="sm" variant="ghost" onclick={() => void browser.open('')}
                >Home folder</Button
              >
            </div>
          </div>
        {:else if browser.loaded}
          {#if naming === ''}{@render editName(true)}{/if}
          {#each rows as entry (entry.name)}
            {@const active = entry.name === browser.selected}
            {#if naming === entry.name}{@render editName(entry.folder)}{:else}
              <div
                in:fade
                role="option"
                aria-selected={active}
                tabindex="-1"
                data-entry={entry.name}
                class={[
                  'group flex h-7 items-center gap-2 rounded-md px-2 text-sm select-none [contain-intrinsic-height:28px] [content-visibility:auto]',
                  active ? 'bg-selected text-foreground' : 'text-secondary-foreground hover:bg-accent'
                ]}
                onpointerdown={() => (browser.selected = entry.name)}
                ondblclick={() => open(entry)}
              >
                {#if entry.folder}<Folder class="size-4 text-muted-foreground" />{:else}<FileText
                    class="size-4 text-faint"
                  />{/if}
                <span
                  class="min-w-0 grow truncate"
                  title={[
                    entry.name,
                    entry.symlink ? 'Symbolic link' : '',
                    entry.mode == null ? '' : (entry.mode & 0o7777).toString(8)
                  ]
                    .filter(Boolean)
                    .join(' - ')}>{entry.symlink ? '↗ ' : ''}{entry.name}</span
                >
                {#if dated}<span
                    transition:fade
                    class="w-20 shrink-0 text-right text-xs text-faint tabular"
                    >{day(entry.modified)}</span
                  >{/if}
                <span class="w-14 shrink-0 text-right text-xs text-faint tabular"
                  >{entry.folder ? '' : bytes(entry.size)}</span
                >
              </div>
            {/if}
          {:else}
            <p class="px-2 py-1 text-sm text-muted-foreground">
              {concealed ? 'Only hidden files here.' : 'This folder is empty.'}
            </p>
          {/each}
          {#if browser.partial}<p transition:slide class="px-2 py-2 text-xs text-muted-foreground">
              Showing the first 2,000 entries.
            </p>{/if}
        {:else}
          <div in:fade class="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground">
            <Spinner />Opening folder
          </div>
        {/if}
      </div>
      {#if over}
        <div
          transition:fade
          class="pointer-events-none absolute inset-1 grid place-items-center rounded-md bg-background/85 text-sm font-medium shadow-[inset_0_0_0_1px_var(--ring)]"
        >
          Drop to upload to {browser.path}
        </div>
      {/if}
    </ContextMenu.Trigger>
    <ContextMenu.Content
      class="w-56"
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        if (naming === null) list?.focus()
      }}
    >
      {#if target}
        {@const entry = target}
        {#if !entry.symlink}<ContextMenu.Item onSelect={() => open(entry)}
            >{#if entry.folder}<Folder />{:else}<FileIcon />{/if}{entry.folder
              ? 'Open'
              : 'Open in editor'}</ContextMenu.Item
          >
          {#if !entry.folder}<ContextMenu.Item onSelect={() => void download(entry)}
              ><Download />Download</ContextMenu.Item
            >{/if}{/if}
        {#if entry.folder}<ContextMenu.Item onSelect={() => upload(at(entry))}
            ><Upload />Upload here</ContextMenu.Item
          >
          {#if hasShell(server)}<ContextMenu.Item
              onSelect={() => void servers.run(server.id, 'cd ' + quote(at(entry)))}
              ><Terminal />Type cd to this folder</ContextMenu.Item
            >{/if}{/if}
        <ContextMenu.Item onSelect={() => void servers.copy(at(entry), 'Path copied.')}
          ><Copy />Copy path</ContextMenu.Item
        >
        <ContextMenu.Separator />
        <ContextMenu.Item onSelect={() => begin(entry)}><Pencil />Rename</ContextMenu.Item>
        <ContextMenu.Item tone="danger" onSelect={() => void remove(entry)}
          ><Trash />Delete</ContextMenu.Item
        >
      {:else}
        <ContextMenu.Item onSelect={() => upload()}><Upload />Upload</ContextMenu.Item>
        <ContextMenu.Item onSelect={() => begin(null)}><FolderPlus />New folder</ContextMenu.Item>
        <ContextMenu.Item onSelect={() => void browser.open()}><Reload />Refresh</ContextMenu.Item>
        <ContextMenu.Item onSelect={() => void servers.copy(browser.path, 'Path copied.')}
          ><Copy />Copy folder path</ContextMenu.Item
        >
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
{/if}
