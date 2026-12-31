<script lang="ts">
  import { onMount } from 'svelte'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Import from '@lucide/svelte/icons/file-down'
  import KeyRound from '@lucide/svelte/icons/key-round'
  import Lock from '@lucide/svelte/icons/lock-keyhole'
  import Plus from '@lucide/svelte/icons/plus'
  import Search from '@lucide/svelte/icons/search'
  import ServerIcon from '@lucide/svelte/icons/server'
  import Shield from '@lucide/svelte/icons/shield-check'
  import { Button, ContextMenu, DropdownMenu, Empty, Skeleton, Spinner, Tip } from '$lib/ui'
  import { fade, flip, slide, time } from '$lib/ui/motion'
  import X from '@lucide/svelte/icons/x'
  import EnvTag from './EnvTag.svelte'
  import ServerMenu from './ServerMenu.svelte'
  import { formatAddress, parseAddress } from './address'
  import { hasShell, protocols } from './protocols'
  import { servers } from './state.svelte'
  import type { Auth, Server } from './types'

  let query = $state('')
  let nav: HTMLElement
  let field = $state<HTMLInputElement | null>(null)

  const address = $derived(parseAddress(query))
  const matches = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return servers.visible.filter((s) => {
      const text = [
        s.name,
        s.username + '@' + s.host + ':' + s.port,
        s.folder,
        s.environment,
        ...s.tags
      ]
        .join(' ')
        .toLowerCase()
      return words.every((word) => text.includes(word))
    })
  })
  const groups = $derived.by(() => {
    const byName = (a: Server, b: Server) => a.name.localeCompare(b.name, undefined, { numeric: true })
    const rows = [...matches].sort(byName)
    const folders = servers.folders
      .map((folder) => ({ folder, rows: rows.filter((s) => s.folder === folder) }))
      .filter((group) => group.rows.length)
    const loose = rows.filter((s) => !s.folder)
    return loose.length ? [...folders, { folder: '', rows: loose }] : folders
  })
  const methods = $derived.by(() => {
    const kind = address?.protocol ?? 'ssh'
    if (kind === 'ftp' || kind === 'rdp')
      return [
        {
          auth: 'password' as Auth,
          label: kind === 'rdp' ? 'Connect to the desktop' : 'Connect to files',
          icon: protocols[kind].icon
        }
      ]
    const all: { auth: Auth; label: string; icon: typeof Lock }[] = [
      { auth: 'password', label: 'Connect with password', icon: Lock },
      { auth: 'key', label: 'Connect with a key file', icon: KeyRound },
      { auth: 'agent', label: 'Connect with the SSH agent', icon: Shield }
    ]
    return all.sort((a, b) => Number(b.auth === servers.quick) - Number(a.auth === servers.quick))
  })
  // The overview belongs to the picked server only while no tab is open.
  const selected = $derived(servers.current?.id ?? '')

  function quick(auth: Auth) {
    if (!address) return
    const target = address
    query = ''
    void servers.quickConnect(target, auth)
  }
  function toggle(folder: string) {
    servers.collapsed = servers.collapsed.includes(folder)
      ? servers.collapsed.filter((f) => f !== folder)
      : [...servers.collapsed, folder]
    servers.remember()
  }
  function submit() {
    if (address && !matches.length) quick(methods[0].auth)
    else if (query && matches.length) {
      const target = groups[0].rows[0]
      query = ''
      void servers.openServer(target.id)
    }
  }
  function move(event: KeyboardEvent) {
    const rows = Array.from(nav.querySelectorAll<HTMLElement>('[data-row]'))
    const index = rows.indexOf(document.activeElement as HTMLElement)
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1 }[event.key]
    if (next === undefined || (index < 0 && event.key !== 'ArrowDown')) return
    event.preventDefault()
    if (next < 0) field?.focus()
    else rows[Math.min(next, rows.length - 1)]?.focus()
  }
  onMount(() => void servers.start())
</script>

<div class="flex h-full min-h-0 flex-col">
  <div class="flex items-center gap-1 px-2 pb-2">
    <label
      class="flex h-8 min-w-0 grow items-center gap-2 rounded-md px-2 text-muted-foreground transition-colors focus-within:bg-muted hover:bg-muted"
    >
      <Search class="size-4" />
      <input
        bind:this={field}
        bind:value={query}
        class="w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        placeholder="Filter or user@host"
        aria-label="Filter servers, or type user@host to connect"
        spellcheck="false"
        autocomplete="off"
        onkeydown={(event) => {
          if (event.key === 'Enter') submit()
          else if (event.key === 'Escape' && query) {
            event.stopPropagation()
            query = ''
          } else if (event.key === 'ArrowDown') move(event)
        }}
      />
      {#if query}<button
          transition:fade
          aria-label="Clear filter"
          class="text-faint hover:text-foreground"
          onclick={() => (query = '')}><X class="size-3.5" /></button
        >{/if}
    </label>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="icon" aria-label="Add server" title="Add server"
            ><Plus /></Button
          >
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item onSelect={() => servers.create()}><ServerIcon />New server</DropdownMenu.Item
        >
        <DropdownMenu.Item onSelect={() => (servers.dialog = { kind: 'import' })}
          ><Import />Import from SSH config</DropdownMenu.Item
        >
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>

  <nav bind:this={nav} class="min-h-0 grow overflow-y-auto px-2 pb-3" aria-label="Servers">
    {#if address}
      <p transition:slide class="truncate px-2 pt-1 pb-1 font-mono text-xs text-foreground">
        {formatAddress(address)}
      </p>
      {#each methods as method (method.auth)}
        <button
          animate:flip
          transition:slide
          data-row
          class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-secondary-foreground outline-none hover:bg-accent focus-visible:bg-accent"
          onclick={() => quick(method.auth)}
          onkeydown={move}
        >
          <method.icon class="size-4 text-muted-foreground" />{method.label}
        </button>
      {/each}
      {#if matches.length}<div transition:slide class="mx-2 my-2 h-px bg-border"></div>{/if}
    {/if}

    {#if !servers.loaded && !servers.failure}
      {#each [70, 52, 61] as width (width)}
        <div class="flex h-8 items-center gap-2 px-2">
          <Skeleton class="size-4" /><Skeleton class="h-3" style="width:{width}%" />
        </div>
      {/each}
    {:else if servers.failure}
      <div in:fade class="px-2 py-3 text-sm text-muted-foreground">
        <p>{servers.failure}</p>
        <Button class="mt-2" variant="secondary" size="sm" onclick={() => void servers.refresh()}
          >Try again</Button
        >
      </div>
    {:else}
      {#each groups as group (group.folder)}
        {@const open = !!query || !servers.collapsed.includes(group.folder)}
        {#if group.folder || groups.length > 1}
          <button
            transition:fade
            class="mt-2 flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-xs font-medium text-muted-foreground first:mt-0 hover:text-foreground"
            aria-expanded={open}
            onclick={() => toggle(group.folder)}
          >
            <span class="truncate">{group.folder || 'No folder'}</span>
            <span class="ml-auto text-faint tabular">{group.rows.length}</span>
            <Chevron class={['size-3.5 text-faint transition-transform', !open && '-rotate-90']} />
          </button>
        {/if}
        {#if open}
          <div transition:slide>
            {#each group.rows as server (server.id)}
              {@const busy = servers.connecting(server.id)}
              {@const kind = protocols[server.protocol]}

              <div animate:flip transition:slide={{ duration: query ? 0 : time.base }}>
                <ContextMenu.Root>
                  <ContextMenu.Trigger
                    class={[
                      'group/row relative flex h-8 items-center rounded-md transition-colors duration-120 data-[state=open]:bg-accent',
                      server.id === selected ? 'bg-selected' : 'hover:bg-accent'
                    ]}
                  >
                    <button
                      data-row
                      class="flex h-full min-w-0 grow items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-current={server.id === selected}
                      title={formatAddress(server) +
                        (server.tags.length ? '\n' + server.tags.join(', ') : '')}
                      onclick={(event) => {
                        // Keyboard clicks have no pointer detail: Enter connects.
                        if (event.detail === 0) void servers.openServer(server.id)
                        else servers.pick(server.id)
                      }}
                      ondblclick={() => void servers.openServer(server.id)}
                      onkeydown={move}
                    >
                      {#if busy}<Spinner class="size-4" />
                      {:else}{@const Icon = hasShell(server)
                          ? ServerIcon
                          : protocols[server.protocol].icon}<Icon
                          class="size-4 {server.connected ? 'text-positive' : 'text-faint'}"
                        />{/if}
                      <span
                        class="min-w-0 truncate text-sm {server.id === selected || server.connected
                          ? 'text-foreground'
                          : 'text-secondary-foreground'}">{server.name}</span
                      >
                      <EnvTag environment={server.environment} class="ml-auto" />
                      <span
                        class="flex w-5 shrink-0 justify-end text-xs text-muted-foreground tabular group-focus-within/row:opacity-0 group-hover/row:opacity-0"
                      >
                        {#if server.connected}<span transition:fade class="sr-only"
                            >Connected{hasShell(server) ? ', terminals:' : ''}</span
                          >{hasShell(server) ? server.terminals.length : ''}{/if}
                      </span>
                    </button>
                    <div
                      class="absolute right-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
                    >
                      <Tip text={server.connected ? kind.again : kind.connect}>
                        {#snippet children({ props })}
                          <Button
                            {...props}
                            variant="ghost"
                            size="icon-xs"
                            aria-label={(server.connected ? kind.again + ' on ' : 'Connect to ') +
                              server.name}
                            onclick={() => void servers.launch(server.id)}><kind.icon /></Button
                          >
                        {/snippet}
                      </Tip>
                    </div>
                  </ContextMenu.Trigger>
                  <ContextMenu.Content class="w-56"
                    ><ServerMenu {server} kit={ContextMenu} /></ContextMenu.Content
                  >
                </ContextMenu.Root>
              </div>
            {/each}
          </div>
        {/if}
      {:else}
        {#if query && !address}
          <p in:fade class="px-2 py-2 text-sm text-muted-foreground">
            No server matches. Type user@host to connect to a new one, with ftp:// or rdp:// before it
            for those.
          </p>
        {:else if !query}
          <Empty icon={ServerIcon} title="No servers yet">
            <Button size="sm" variant="secondary" onclick={() => servers.create()}>New server</Button>
          </Empty>
        {/if}
      {/each}
    {/if}
  </nav>
</div>
