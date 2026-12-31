<script lang="ts">
  import Down from '@lucide/svelte/icons/rows-2'
  import Plug from '@lucide/svelte/icons/plug'
  import Right from '@lucide/svelte/icons/columns-2'
  import Terminal from '@lucide/svelte/icons/square-terminal'
  import X from '@lucide/svelte/icons/x'
  import TerminalView from '$lib/terminal/TerminalView.svelte'
  import { Button, ContextMenu, Kbd, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import EnvTag from './EnvTag.svelte'
  import { formatAddress } from './address'
  import { servers, type Shell } from './state.svelte'

  let { shell, alone }: { shell: Shell; alone: boolean } = $props()
  const server = $derived(servers.find(shell.server))
  const focused = $derived(servers.shell?.key === shell.key)
  const label = $derived(
    `Terminal output from ${server?.name ?? 'server'}${server?.environment === 'production' ? ' (production)' : ''}`
  )
  const waiting = $derived.by(() => {
    if (!server) return ''
    if (server.jumpId)
      return `Going through ${servers.find(server.jumpId)?.name ?? 'the jump host'} first. Answer any prompt that appears.`
    if (!server.fingerprint) return 'On the first connection hwork asks you to check the server’s key.'
    if (server.auth === 'key')
      return server.keyPath
        ? 'Signing in with the selected key.'
        : 'Choose the private key file when asked.'
    if (server.auth === 'password') return 'If no password is saved, hwork asks for it.'
    return 'Signing in with your SSH agent.'
  })
</script>

{#if server}
  <div
    transition:fade
    class="flex h-full min-h-0 min-w-0 flex-col bg-well"
    onfocusin={() => servers.focus(shell.key)}
    role="presentation"
  >
    {#if !alone}
      <div
        transition:fade
        class="flex h-7 shrink-0 items-center gap-1.5 border-b bg-background pr-1 pl-3 text-xs"
      >
        <Terminal class="size-3.5 {shell.phase === 'live' ? 'text-positive' : 'text-faint'}" />
        <span class="truncate {focused ? 'font-medium text-foreground' : 'text-muted-foreground'}"
          >{server.name}</span
        >
        <EnvTag environment={server.environment} />
        {#if shell.core.folder}<span transition:fade class="truncate font-mono text-2xs text-faint"
            >{shell.core.folder}</span
          >{/if}
        <Button
          variant="ghost"
          size="icon-xs"
          class="ml-auto"
          aria-label="Close this pane"
          onclick={() => void servers.closeShell(shell.key)}><X /></Button
        >
      </div>
    {/if}
    {#if shell.phase === 'connecting' && !shell.opened}
      <div in:fade class="m-auto flex max-w-sm flex-col items-center p-6 text-center" role="status">
        <Spinner class="mb-4 size-5" />
        <p class="text-base font-medium">Connecting to {server.name}</p>
        <p class="mt-0.5 font-mono text-xs text-muted-foreground">{formatAddress(server)}</p>
        {#if !server.connected}<p
            transition:fade
            class="mt-3 text-sm text-balance text-muted-foreground"
          >
            {waiting}
          </p>{/if}
        <Button
          class="mt-4"
          variant="secondary"
          size="sm"
          onclick={() => void servers.cancel(shell.key)}>Cancel</Button
        >
      </div>
    {:else if shell.phase === 'failed' && shell.problem && !shell.opened}
      <div in:fade class="m-auto flex max-w-md flex-col items-center p-6 text-center" role="alert">
        <p class="text-base font-medium">{shell.problem.title}</p>
        <p class="mt-1 text-sm text-balance text-muted-foreground">{shell.problem.text}</p>
        <div class="mt-4 flex flex-wrap justify-center gap-2">
          <Button onclick={() => servers.restart(shell.key)}>Try again</Button>
          {#if shell.problem.fix === 'trust'}{@render verify()}{/if}
          {#if shell.problem.fix === 'forget'}{@render another()}{/if}
          <Button variant="ghost" onclick={() => servers.editProfile(server.id)}>Edit server</Button>
        </div>
      </div>
    {:else}
      <div in:fade class="min-h-0 grow">
        <TerminalView core={shell.core} {label}>
          {#snippet menu()}
            <ContextMenu.Separator />
            <ContextMenu.Item onSelect={() => void servers.split('right')}
              ><Right />Split right<span class="ml-auto"><Kbd keys="Alt Shift +" /></span
              ></ContextMenu.Item
            >
            <ContextMenu.Item onSelect={() => void servers.split('down')}
              ><Down />Split down<span class="ml-auto"><Kbd keys="Alt Shift -" /></span
              ></ContextMenu.Item
            >
            <ContextMenu.Item onSelect={() => void servers.closeShell(shell.key)}
              ><X />Close terminal</ContextMenu.Item
            >
          {/snippet}
        </TerminalView>
      </div>
      {#if shell.phase === 'connecting'}
        <div
          in:fade
          class="flex min-h-11 shrink-0 items-center gap-2 border-t bg-background px-3 py-2 text-sm"
          role="status"
        >
          <Spinner />
          <span class="shrink-0">Reconnecting</span>
          <span class="truncate text-muted-foreground">{server.connected ? '' : waiting}</span>
          <Button
            class="ml-auto"
            size="sm"
            variant="secondary"
            onclick={() => void servers.cancel(shell.key)}>Cancel</Button
          >
        </div>
      {:else if shell.phase === 'failed' && shell.problem}
        <div
          in:fade
          class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t bg-background px-3 py-2.5 text-sm"
          role="alert"
        >
          <div class="min-w-48 flex-1">
            <p class="font-medium">{shell.problem.title}</p>
            <p class="text-muted-foreground">{shell.problem.text}</p>
          </div>
          <div class="flex gap-2">
            <Button size="sm" onclick={() => servers.restart(shell.key)}>Try again</Button>
            {#if shell.problem.fix === 'trust'}{@render verify()}{/if}
            {#if shell.problem.fix === 'forget'}{@render another()}{/if}
            <Button size="sm" variant="ghost" onclick={() => void servers.closeShell(shell.key)}
              >Close</Button
            >
          </div>
        </div>
      {:else if shell.phase === 'ended'}
        <div
          in:fade
          class="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t bg-background px-3 py-2 text-sm"
          role="status"
        >
          <Plug class="size-4 text-faint" />
          <span>{shell.lost ? 'Disconnected' : 'The shell exited'}</span>
          <span class="text-muted-foreground"
            >Press Enter to {shell.lost ? 'reconnect' : 'open a new one'}.</span
          >
          <Button class="ml-auto" size="sm" onclick={() => servers.restart(shell.key)}
            >{shell.lost ? 'Reconnect' : 'New shell'}</Button
          >
          <Button size="sm" variant="ghost" onclick={() => void servers.closeShell(shell.key)}
            >Close</Button
          >
        </div>
      {/if}
    {/if}
  </div>
{/if}

{#snippet verify()}
  <Button
    size={shell.opened ? 'sm' : 'default'}
    variant="outline"
    onclick={async () => {
      if (await servers.trust(shell.server)) servers.restart(shell.key)
    }}>Review new key</Button
  >
{/snippet}

{#snippet another()}
  <Button
    size={shell.opened ? 'sm' : 'default'}
    variant="outline"
    onclick={async () => {
      await servers.forget(shell.server)
      servers.restart(shell.key)
    }}>Enter another password</Button
  >
{/snippet}
