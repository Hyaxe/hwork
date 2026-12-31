<script lang="ts">
  import { onMount } from 'svelte'
  import Bot from '@lucide/svelte/icons/bot'
  import Activity from '@lucide/svelte/icons/activity'
  import Down from '@lucide/svelte/icons/rows-2'
  import Files from '@lucide/svelte/icons/folder'
  import Enlarge from '@lucide/svelte/icons/maximize'
  import Import from '@lucide/svelte/icons/file-down'
  import Keyboard from '@lucide/svelte/icons/keyboard'
  import Right from '@lucide/svelte/icons/columns-2'
  import ServerIcon from '@lucide/svelte/icons/server'
  import { app } from '$lib/app/app.svelte'
  import Resize from '$lib/app/Resize.svelte'
  import AskDialog from '$lib/terminal/AskDialog.svelte'
  import { Button, Empty, Spinner, Tip } from '$lib/ui'
  import { fade, panel } from '$lib/ui/motion'
  import DesktopPane from './DesktopPane.svelte'
  import FileEditor from './FileEditor.svelte'
  import FilesPane from './FilesPane.svelte'
  import ImportDialog from './ImportDialog.svelte'
  import Overview from './Overview.svelte'
  import ServerChat from './ServerChat.svelte'
  import ServerDialog from './ServerDialog.svelte'
  import SplitView from './SplitView.svelte'
  import StatsBar from './StatsBar.svelte'
  import Tabs from './Tabs.svelte'
  import Tunnels from './Tunnels.svelte'
  import { hasChat, hasFiles, hasShell } from './protocols'
  import { servers } from './state.svelte'

  const tab = $derived(servers.tab)
  const server = $derived(servers.current)
  let width = $state(1000)
  /** Without room for both, the chat takes the place of the files. */
  const roomy = $derived(width >= 900)
  const shell = $derived(hasShell(server))
  const chat = $derived(hasChat(server) && servers.chatOpen)
  /** A tab of folders already is what the pane shows. */
  const beside = $derived(!!tab && tab.kind !== 'files' && hasFiles(server))
  const desktop = $derived(tab?.kind === 'desktop' && servers.desktop?.live ? servers.desktop : null)
  const files = $derived(beside && servers.filesOpen && (roomy || !chat))
  onMount(() => void servers.start())
</script>

<!-- w-0 keeps long tabs from widening the window grid. -->
<section class="flex min-h-0 w-0 min-w-0 grow flex-col" aria-label="Servers">
  <header class="flex h-11 shrink-0 items-center gap-2 border-b pr-2 pl-2">
    <Tabs />
    {#if server}
      <div transition:fade class="flex shrink-0 items-center gap-0.5">
        {#if tab?.kind === 'terminal'}
          <Tip text="Split right" keys="Alt Shift +"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Split right"
                onclick={() => void servers.split('right')}><Right /></Button
              >{/snippet}</Tip
          >
          <Tip text="Split down" keys="Alt Shift -"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Split down"
                onclick={() => void servers.split('down')}><Down /></Button
              >{/snippet}</Tip
          >
        {/if}
        {#if desktop}
          <Tip text="Send Ctrl Alt Del"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Send Ctrl Alt Del"
                onclick={() => desktop.combine('ControlLeft', 'AltLeft', 'Delete')}><Keyboard /></Button
              >{/snippet}</Tip
          >
          <Tip text="Full screen"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Full screen"
                onclick={() => void desktop.enlarge().catch((error) => app.error(error))}
                ><Enlarge /></Button
              >{/snippet}</Tip
          >
        {/if}
        {#if shell}
          <Tunnels {server} />
          <Tip text={servers.statsOpen ? 'Hide live stats' : 'Show live stats'}
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Live stats"
                aria-pressed={servers.statsOpen}
                onclick={() => {
                  servers.statsOpen = !servers.statsOpen
                  servers.remember()
                }}><Activity /></Button
              >{/snippet}</Tip
          >
        {/if}
        {#if beside}
          <Tip text={files ? 'Hide files' : 'Show files'}
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Files"
                aria-pressed={files}
                onclick={() => {
                  servers.filesOpen = !files
                  if (servers.filesOpen && !roomy) servers.chatOpen = false
                  servers.remember()
                }}><Files /></Button
              >{/snippet}</Tip
          >
        {/if}
        {#if hasChat(server)}
          <Tip text={chat ? 'Hide chat' : 'Chat about this server'}
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Server chat"
                aria-pressed={chat}
                onclick={() => servers.toggleChat()}><Bot /></Button
              >{/snippet}</Tip
          >
        {/if}
      </div>
    {/if}
  </header>

  <div class="flex min-h-0 grow" bind:clientWidth={width}>
    {#if tab?.kind === 'terminal'}
      <div in:fade class="min-w-0 grow"><SplitView layout={tab.layout} alone /></div>
    {:else if tab?.kind === 'files'}
      {#if server}
        <div in:fade class="flex min-w-0 grow flex-col">
          {#key server.id}<FilesPane {server} />{/key}
        </div>
      {/if}
    {:else if tab?.kind === 'desktop'}
      {#if server}{#key server.id}<DesktopPane {server} />{/key}{/if}
    {:else if tab}
      {#key tab.id + tab.path}<FileEditor {tab} />{/key}
    {:else if server}
      <Overview {server} />
    {:else if servers.failure}
      <Empty icon={ServerIcon} title="Servers could not be loaded" text={servers.failure}>
        <Button onclick={() => void servers.refresh()}>Try again</Button>
      </Empty>
    {:else if !servers.loaded}
      <div in:fade class="m-auto"><Spinner class="size-5" /></div>
    {:else if servers.visible.length}
      <Empty
        icon={ServerIcon}
        title="Pick a server"
        text="Double-click a server to connect, or type user@host in the filter to reach a new one."
      />
    {:else}
      <Empty
        icon={ServerIcon}
        title="Add your first server"
        text="Terminals and files over SSH, SFTP and FTP folders, and Windows remote desktops. Chats cannot reach a server until you allow it."
      >
        <Button size="sm" onclick={() => servers.create()}>New server</Button>
        <Button size="sm" variant="outline" onclick={() => (servers.dialog = { kind: 'import' })}
          ><Import />Import from SSH config</Button
        >
      </Empty>
    {/if}
    {#if files && server}
      <aside
        transition:panel={{ side: 'right' }}
        class="relative flex shrink-0 flex-col border-l"
        style:width="{Math.min(servers.filesWidth, Math.max(240, width * (chat ? 0.25 : 0.45)))}px"
        aria-label="Files on {server.name}"
      >
        <Resize
          bind:width={servers.filesWidth}
          min={240}
          max={640}
          side="left"
          label="Files width"
          done={() => servers.remember()}
        />
        {#key server.id}<FilesPane {server} />{/key}
      </aside>
    {/if}
    {#if chat && server}
      <aside
        transition:panel={{ side: 'right' }}
        class="relative flex shrink-0 flex-col border-l"
        style:width="{Math.min(servers.chatWidth, Math.max(300, width * 0.5))}px"
        aria-label="Chat about {server.name}"
      >
        <Resize
          bind:width={servers.chatWidth}
          min={300}
          max={720}
          side="left"
          label="Chat width"
          done={() => servers.remember()}
        />
        <ServerChat {server} />
      </aside>
    {/if}
  </div>
  {#if shell && server?.connected && servers.statsOpen}
    {#key server.sessionId}<StatsBar {server} />{/key}
  {/if}
</section>

{#if servers.dialog?.kind === 'edit'}
  {#key servers.dialog.draft}<ServerDialog initial={servers.dialog.draft} />{/key}
{:else if servers.dialog?.kind === 'import'}
  <ImportDialog />
{/if}
<AskDialog asker={servers.asker} />
