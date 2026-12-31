<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy'
  import More from '@lucide/svelte/icons/ellipsis'
  import Terminal from '@lucide/svelte/icons/square-terminal'
  import { Button, DropdownMenu, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import EnvTag from './EnvTag.svelte'
  import ServerMenu from './ServerMenu.svelte'
  import { formatAddress } from './address'
  import { servers } from './state.svelte'
  import type { Server } from './types'

  let { server }: { server: Server } = $props()
  const methods = {
    agent: 'SSH agent',
    key: 'Private key, chosen when connecting',
    password: 'Password'
  }
  const jump = $derived(server.jumpId ? servers.find(server.jumpId) : undefined)
</script>

<div class="min-w-0 grow overflow-y-auto">
  <div class="mx-auto flex max-w-xl flex-col px-8 pt-[12vh] pb-12">
    <div class="flex items-center gap-2.5">
      <h1 class="min-w-0 truncate text-xl font-semibold tracking-tight">{server.name}</h1>
      <EnvTag environment={server.environment} />
    </div>
    <div class="mt-1 flex items-center gap-1">
      <span class="truncate font-mono text-sm text-muted-foreground">{formatAddress(server)}</span>
      <Tip text="Copy address"
        >{#snippet children({ props })}<Button
            {...props}
            variant="ghost"
            size="icon-xs"
            aria-label="Copy address"
            onclick={() => servers.copyAddress(server)}><Copy /></Button
          >{/snippet}</Tip
      >
    </div>
    <div class="mt-5 flex items-center gap-2">
      <Button onclick={() => void servers.launch(server.id)}
        ><Terminal />{server.connected ? 'New terminal' : 'Connect'}</Button
      >
      <Button variant="outline" onclick={() => servers.editProfile(server.id)}>Edit</Button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}<Button
              {...props}
              variant="ghost"
              size="icon"
              aria-label="More actions"><More /></Button
            >{/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" class="w-56"
          ><ServerMenu {server} kit={DropdownMenu} /></DropdownMenu.Content
        >
      </DropdownMenu.Root>
    </div>

    <dl
      class="mt-8 grid grid-cols-[8rem_minmax(0,1fr)] gap-y-2.5 border-t pt-5 text-sm [&_dt]:text-muted-foreground"
    >
      <dt>Status</dt>
      <dd class={server.connected ? 'text-positive' : ''}>
        {server.connected
          ? `Connected, ${server.terminals.length} ${server.terminals.length === 1 ? 'terminal' : 'terminals'}`
          : 'Not connected'}
      </dd>
      <dt>Signs in with</dt>
      <dd>{server.keyPath || methods[server.auth]}</dd>
      {#if jump}<dt transition:fade>Goes through</dt>
        <dd transition:fade>{jump.name}</dd>{/if}
      {#if server.folder}<dt transition:fade>Folder</dt>
        <dd transition:fade>{server.folder}</dd>{/if}
      {#if server.tags.length}<dt transition:fade>Tags</dt>
        <dd transition:fade>{server.tags.join(', ')}</dd>{/if}
      <dt>Server key</dt>
      {#if server.fingerprint}
        <dd in:fade>
          Trusted
          <span class="mt-0.5 block font-mono text-xs break-all text-muted-foreground select-text"
            >{server.fingerprint}</span
          >
        </dd>
      {:else}
        <dd in:fade class="text-muted-foreground">
          Not checked yet. hwork shows its fingerprint on the first connection.
        </dd>
      {/if}
      {#if server.forwards.length}
        <dt transition:fade>Saved tunnels</dt>
        <dd transition:fade class="font-mono text-xs leading-5">
          {#each server.forwards as forward (forward.id)}
            <div animate:flip transition:slide class="truncate">
              {forward.localPort || 'any port'} → {forward.target}:{forward.remotePort}
            </div>
          {/each}
        </dd>
      {/if}
    </dl>
  </div>
</div>
