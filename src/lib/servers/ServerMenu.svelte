<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy'
  import Duplicate from '@lucide/svelte/icons/copy-plus'
  import Files from '@lucide/svelte/icons/folder'
  import Key from '@lucide/svelte/icons/key-round'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Split from '@lucide/svelte/icons/columns-2'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Tunnel from '@lucide/svelte/icons/waypoints'
  import Unplug from '@lucide/svelte/icons/unplug'
  import type { ContextMenu, DropdownMenu } from '$lib/ui'
  import { hasShell, protocols } from './protocols'
  import { servers } from './state.svelte'
  import type { Server } from './types'

  let { server, kit }: { server: Server; kit: typeof ContextMenu | typeof DropdownMenu } = $props()
  const Item = $derived(kit.Item as typeof ContextMenu.Item)
  const Separator = $derived(kit.Separator)
  const kind = $derived(protocols[server.protocol])
  const shell = $derived(hasShell(server))

  async function reveal(what: 'files' | 'tunnels') {
    if (!(await servers.openServer(server.id))) return
    if (what === 'files') {
      servers.filesOpen = true
      servers.remember()
    } else servers.tunnelsOpen = true
  }
</script>

<Item onSelect={() => void servers.launch(server.id)}
  ><kind.icon />{server.connected ? kind.again : kind.connect}</Item
>
{#if shell && servers.tab?.kind === 'terminal'}
  <Item onSelect={() => void servers.split('right', server.id)}
    ><Split />Open beside current terminal</Item
  >
{/if}
{#if shell}
  <Item onSelect={() => void reveal('files')}><Files />Files</Item>
  <Item onSelect={() => void reveal('tunnels')}><Tunnel />Tunnels</Item>
{/if}
<Separator />
<Item onSelect={() => servers.copyAddress(server)}><Copy />Copy address</Item>
<Item onSelect={() => servers.editProfile(server.id)}><Pencil />Edit</Item>
<Item onSelect={() => servers.editProfile(server.id, true)}><Duplicate />Duplicate</Item>
{#if server.auth !== 'agent'}
  <Item onSelect={() => void servers.forget(server.id)}
    ><Key />Forget saved {server.auth === 'key' ? 'passphrase' : 'password'}</Item
  >
{/if}
<Separator />
{#if server.connected}
  <Item onSelect={() => void servers.disconnect(server.id)}><Unplug />Disconnect</Item>
{/if}
<Item tone="danger" onSelect={() => void servers.remove(server.id)}><Trash />Remove</Item>
