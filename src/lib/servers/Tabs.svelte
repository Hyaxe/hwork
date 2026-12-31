<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot'
  import CopyX from '@lucide/svelte/icons/copy-x'
  import FileText from '@lucide/svelte/icons/file-text'
  import Files from '@lucide/svelte/icons/hard-drive'
  import Monitor from '@lucide/svelte/icons/monitor'
  import Plus from '@lucide/svelte/icons/plus'
  import Terminal from '@lucide/svelte/icons/square-terminal'
  import X from '@lucide/svelte/icons/x'
  import { Button, ContextMenu, DropdownMenu, Spinner } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import EnvTag from './EnvTag.svelte'
  import { basename, formatAddress } from './address'
  import { hasShell, protocols } from './protocols'
  import { leaves, servers } from './state.svelte'
  import type { Tab } from './types'

  let dragged = $state('')
  const byUse = $derived(
    [...servers.visible].sort(
      (a, b) =>
        Number(b.id === servers.current?.id) - Number(a.id === servers.current?.id) ||
        Number(b.connected) - Number(a.connected) ||
        a.name.localeCompare(b.name)
    )
  )
  const openers = $derived(
    [
      { title: 'New terminal on', rows: byUse.filter(hasShell) },
      { title: 'Files and desktops', rows: byUse.filter((server) => !hasShell(server)) }
    ].filter((group) => group.rows.length)
  )
  const views = $derived.by(() =>
    servers.tabs.map((tab) => {
      if (tab.kind === 'files' || tab.kind === 'desktop') {
        const server = servers.find(tab.server)
        const link = servers.links.get(tab.server)
        return {
          tab,
          name: server?.name ?? 'Server',
          hint: server ? formatAddress(server) : '',
          environment:
            server?.environment === 'production' ? ('production' as const) : ('none' as const),
          state: link?.phase ?? (server?.connected ? 'live' : 'closed'),
          panes: 1,
          dirty: false,
          driven: !!server?.chats.some((chat) => chat.state !== 'stopped')
        }
      }
      if (tab.kind === 'file') {
        const server = servers.find(tab.server)
        return {
          tab,
          name: basename(tab.path),
          hint: `${server?.name ?? ''}  ${tab.path}`,
          environment:
            server?.environment === 'production' ? ('production' as const) : ('none' as const),
          state: 'file',
          panes: 1,
          dirty: servers.document(tab).dirty,
          driven: false
        }
      }
      const shells = leaves(tab.layout).flatMap((key) => servers.shells.get(key) ?? [])
      const server = servers.find(servers.shells.get(tab.focus)?.server ?? '')
      const environments = shells.map((shell) => servers.find(shell.server)?.environment)
      return {
        tab,
        name: servers.titles[tab.id] ?? 'Terminal',
        hint: server ? formatAddress(server) : '',
        environment: environments.includes('production') ? ('production' as const) : ('none' as const),
        state: shells.some((s) => s.phase === 'connecting')
          ? 'connecting'
          : shells.some((s) => s.phase === 'live')
            ? 'live'
            : shells.some((s) => s.phase === 'failed')
              ? 'failed'
              : 'ended',
        panes: shells.length,
        dirty: false,
        driven: shells.some((shell) => servers.driven(shell))
      }
    })
  )
  function reveal(node: HTMLElement) {
    $effect(() => {
      if (node.dataset.tab === servers.active)
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  function move(event: KeyboardEvent, tab: Tab) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (event.key === 'Delete') return void servers.close(tab.id)
    if (!step) return
    event.preventDefault()
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-server-tabs] [role=tab]'))
    const next =
      buttons[
        (buttons.indexOf(event.currentTarget as HTMLElement) + step + buttons.length) % buttons.length
      ]
    next.focus()
  }
</script>

<div class="flex min-w-0 grow items-center gap-1">
  <div
    class="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
    role="tablist"
    aria-label="Open terminals, files and desktops"
    data-server-tabs
    tabindex="-1"
    onwheel={(event) => (event.currentTarget.scrollLeft += event.deltaY)}
  >
    {#each views as { tab, name, hint, environment, state, panes, dirty, driven } (tab.id)}
      {@const active = tab.id === servers.active}
      <div class="shrink-0" animate:flip transition:slide={{ axis: 'x' }}>
        <ContextMenu.Root>
          <ContextMenu.Trigger class="shrink-0">
            <div
              class={[
                'group flex h-7 max-w-64 items-center rounded-md transition-colors duration-120',
                active
                  ? 'bg-selected text-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                dragged === tab.id && 'opacity-50'
              ]}
              role="presentation"
              draggable="true"
              title={hint}
              data-tab={tab.id}
              {@attach reveal}
              ondragstart={(event) => {
                dragged = tab.id
                event.dataTransfer!.effectAllowed = 'move'
              }}
              ondragover={(event) => {
                if (!dragged) return
                event.preventDefault()
                servers.move(dragged, tab.id)
              }}
              ondragend={() => (dragged = '')}
              onauxclick={(event) => event.button === 1 && void servers.close(tab.id)}
            >
              <button
                role="tab"
                aria-selected={active}
                tabindex={active ? 0 : -1}
                class="flex h-full min-w-0 items-center gap-1.5 rounded-md pr-1 pl-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onclick={() => servers.show(tab.id)}
                onkeydown={(event) => move(event, tab)}
              >
                {#if state === 'file'}<FileText class="size-3.5 text-muted-foreground" />
                {:else if state === 'connecting'}<Spinner />
                {:else if tab.kind === 'files'}<Files
                    class="size-3.5 {state === 'live' ? 'text-positive' : 'text-faint'}"
                  />
                {:else if tab.kind === 'desktop'}<Monitor
                    class="size-3.5 {state === 'live' ? 'text-positive' : 'text-faint'}"
                  />
                {:else}<Terminal
                    class="size-3.5 {state === 'live' ? 'text-positive' : 'text-faint'}"
                  />{/if}
                <span class="truncate">{name}</span>
                {#if panes > 1}<span
                    transition:fade
                    class="text-faint tabular"
                    title="{panes} terminals">×{panes}</span
                  >{/if}
                {#if driven}
                  {@const use = tab.kind === 'desktop' ? 'A chat is here' : 'A chat types here'}
                  <span transition:fade title={use} class="text-muted-foreground"
                    ><Bot class="size-3.5" aria-label={use} /></span
                  >
                {/if}
                <EnvTag {environment} />
                {#if state === 'ended'}<span in:fade class="font-normal text-faint">ended</span>
                {:else if state === 'failed'}<span in:fade class="font-normal text-destructive"
                    >failed</span
                  >{/if}
              </button>
              <button
                class={[
                  'mr-1 grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring',
                  !active && !dirty && 'opacity-0 group-hover:opacity-100'
                ]}
                tabindex={active ? 0 : -1}
                aria-label="Close {name}{dirty ? ', unsaved changes' : ''}"
                onclick={() => void servers.close(tab.id)}
              >
                {#if dirty}<span
                    transition:fade
                    class="size-2 rounded-full bg-foreground group-hover:hidden"
                  ></span>{/if}
                <X class="size-3.5 {dirty ? 'hidden group-hover:block' : ''}" />
              </button>
            </div>
          </ContextMenu.Trigger>
          <ContextMenu.Content>
            {#if tab.kind === 'terminal'}
              {@const server = servers.shells.get(tab.focus)?.server}
              <ContextMenu.Item
                disabled={!server}
                onSelect={() => server && void servers.launch(server)}
                ><Plus />New terminal here</ContextMenu.Item
              >
              <ContextMenu.Separator />
            {/if}
            <ContextMenu.Item onSelect={() => void servers.close(tab.id)}><X />Close</ContextMenu.Item>
            <ContextMenu.Item
              disabled={views.length < 2}
              onSelect={async () => {
                for (const other of [...servers.tabs])
                  if (other.id !== tab.id) await servers.close(other.id)
                servers.show(tab.id)
              }}><CopyX />Close others</ContextMenu.Item
            >
          </ContextMenu.Content>
        </ContextMenu.Root>
      </div>
    {/each}
  </div>
  {#if servers.visible.length}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="icon-sm"
            aria-label="Open a server"
            title="Open a server"><Plus /></Button
          >
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start" class="max-h-96 w-64">
        {#each openers as group (group.title)}
          <DropdownMenu.Label>{group.title}</DropdownMenu.Label>
          {#each group.rows as server (server.id)}
            {@const Icon = protocols[server.protocol].icon}
            <DropdownMenu.Item onSelect={() => void servers.launch(server.id)}>
              <Icon class={server.connected ? 'text-positive!' : ''} /><span class="truncate"
                >{server.name}</span
              >
              <EnvTag environment={server.environment} class="ml-auto" />
            </DropdownMenu.Item>
          {/each}
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/if}
</div>
