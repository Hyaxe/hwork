<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy'
  import Play from '@lucide/svelte/icons/play'
  import Stop from '@lucide/svelte/icons/x'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Tunnel from '@lucide/svelte/icons/waypoints'
  import { call } from '$lib/api'
  import { Button, Field, Input, Popover, Switch, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { servers } from './state.svelte'
  import type { Forward, Server } from './types'

  let { server }: { server: Server } = $props()
  let port = $state('')
  let target = $state('127.0.0.1')
  let local = $state('')
  let keep = $state(false)
  let error = $state('')
  let busy = $state(false)

  const same = (saved: Forward, open: Forward) =>
    saved.target === open.target &&
    saved.remotePort === open.remotePort &&
    (!saved.localPort || saved.localPort === open.localPort)
  const idle = $derived(
    server.forwards.filter((saved) => !server.tunnels.some((open) => same(saved, open)))
  )
  const kept = (open: Forward) => server.forwards.find((saved) => same(saved, open))
  const number = (value: string, least: number) => {
    const parsed = Number(value)
    return value.trim() && Number.isInteger(parsed) && parsed >= least && parsed <= 65535
      ? parsed
      : null
  }

  async function perform(action: string, payload: Record<string, unknown>) {
    if (busy) return false
    busy = true
    error = ''
    try {
      await call('servers', action, { id: server.id, ...payload })
      await servers.refresh()
      return true
    } catch (reason) {
      const text = (reason as Error).message
      error = /EADDRINUSE/.test(text)
        ? 'Another program already uses that local port. Pick another, or leave it empty.'
        : /EACCES/.test(text)
          ? 'Windows reserves that local port. Pick another, or leave it empty.'
          : text
      return false
    } finally {
      busy = false
    }
  }
  async function open(event: SubmitEvent) {
    event.preventDefault()
    const remotePort = number(port, 1)
    const localPort = local.trim() ? number(local, 1) : 0
    if (!remotePort || localPort === null) return void (error = 'Ports are numbers from 1 to 65535.')
    if (await perform('tunnel', { target: target.trim(), remotePort, localPort, save: keep })) {
      port = local = ''
      keep = false
    }
  }
</script>

<Popover.Root bind:open={servers.tunnelsOpen}>
  <Popover.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="ghost"
        size={server.tunnels.length ? 'sm' : 'icon-sm'}
        aria-label="Tunnels{server.tunnels.length ? `, ${server.tunnels.length} open` : ''}"
        title="Tunnels"
        ><Tunnel class={server.tunnels.length ? 'text-positive' : ''} />{#if server.tunnels.length}<span
            transition:fade
            class="tabular">{server.tunnels.length}</span
          >{/if}</Button
      >
    {/snippet}
  </Popover.Trigger>
  <Popover.Content align="end" class="w-[380px] max-w-[calc(100vw-24px)] p-0">
    <div class="px-4 pt-3 pb-1">
      <h2 class="text-sm font-semibold">Tunnels on {server.name}</h2>
      <p class="mt-0.5 text-xs text-muted-foreground">
        Use a port on the server’s side as if it ran on this computer.
      </p>
    </div>

    {#if server.tunnels.length || idle.length}
      <ul transition:slide class="max-h-60 overflow-y-auto px-2 py-1">
        {#each server.tunnels as tunnel (tunnel.id)}
          {@const address = '127.0.0.1:' + tunnel.localPort}
          {@const saved = kept(tunnel)}
          <li
            animate:flip
            transition:slide
            class="group flex h-10 items-center gap-1 rounded-md pr-1 pl-2 hover:bg-muted"
          >
            <div class="min-w-0 grow">
              <p class="truncate font-mono text-xs text-foreground select-text">{address}</p>
              <p class="truncate text-xs text-muted-foreground">
                Open to <span class="font-mono">{tunnel.target}:{tunnel.remotePort}</span>{saved
                  ? ', saved'
                  : ''}
              </p>
            </div>
            <Tip text="Copy local address"
              >{#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Copy {address}"
                  onclick={() => void servers.copy(address, 'Local address copied.')}><Copy /></Button
                >{/snippet}</Tip
            >
            <Tip text="Close tunnel"
              >{#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Close tunnel {address}"
                  disabled={busy}
                  onclick={() => void perform('untunnel', { tunnelId: tunnel.id })}><Stop /></Button
                >{/snippet}</Tip
            >
          </li>
        {/each}
        {#each idle as forward (forward.id)}
          <li
            animate:flip
            transition:slide
            class="group flex h-10 items-center gap-1 rounded-md pr-1 pl-2 hover:bg-muted"
          >
            <div class="min-w-0 grow">
              <p class="truncate font-mono text-xs text-secondary-foreground">
                {forward.target}:{forward.remotePort}
              </p>
              <p class="truncate text-xs text-muted-foreground">
                Saved, {forward.localPort ? 'local port ' + forward.localPort : 'any free local port'}
              </p>
            </div>
            <Tip text={server.connected ? 'Open tunnel' : 'Connect first'}
              >{#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Open tunnel to {forward.target}:{forward.remotePort}"
                  disabled={busy || !server.connected}
                  onclick={() =>
                    void perform('tunnel', {
                      target: forward.target,
                      remotePort: forward.remotePort,
                      localPort: forward.localPort
                    })}><Play /></Button
                >{/snippet}</Tip
            >
            <Tip text="Remove saved tunnel"
              >{#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove saved tunnel to {forward.target}:{forward.remotePort}"
                  disabled={busy}
                  onclick={() => void perform('forgetForward', { tunnelId: forward.id })}
                  ><Trash /></Button
                >{/snippet}</Tip
            >
          </li>
        {/each}
      </ul>
    {/if}

    {#if server.connected}
      <form in:fade class="mt-2 border-t px-4 pt-3 pb-4" onsubmit={open}>
        <div class="grid grid-cols-[88px_minmax(0,1fr)_88px] gap-2">
          <Field label="Remote port"
            >{#snippet children(id)}<Input
                {id}
                class="font-mono text-xs"
                inputmode="numeric"
                placeholder="5432"
                required
                bind:value={port}
              />{/snippet}</Field
          >
          <Field label="Host seen from the server"
            >{#snippet children(id)}<Input
                {id}
                class="font-mono text-xs"
                required
                spellcheck="false"
                bind:value={target}
              />{/snippet}</Field
          >
          <Field label="Local port"
            >{#snippet children(id)}<Input
                {id}
                class="font-mono text-xs"
                inputmode="numeric"
                placeholder="Any free"
                bind:value={local}
              />{/snippet}</Field
          >
        </div>
        {#if error}<p transition:slide class="mt-2 text-xs text-destructive" role="alert">
            {error}
          </p>{/if}
        <div class="mt-3 flex items-center gap-2">
          <Switch id="keep-tunnel" bind:checked={keep} />
          <label for="keep-tunnel" class="text-sm text-secondary-foreground">Keep for next time</label>
          <Button type="submit" size="sm" class="ml-auto" disabled={busy}>Open tunnel</Button>
        </div>
      </form>
    {:else}
      <div in:fade class="mt-2 flex items-center border-t px-4 py-3 text-sm text-muted-foreground">
        Connect to open a tunnel.
        <Button size="sm" class="ml-auto" onclick={() => void servers.openServer(server.id)}
          >Connect</Button
        >
      </div>
    {/if}
  </Popover.Content>
</Popover.Root>
