<script lang="ts">
  import { Button, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { servers } from './state.svelte'
  import type { Server } from './types'

  /** The way into a server without terminals: connecting, what went wrong, or nothing. */
  let { server }: { server: Server } = $props()
  const link = $derived(servers.links.get(server.id))
  const waiting = $derived.by(() => {
    if (server.jumpId)
      return `Going through ${servers.find(server.jumpId)?.name ?? 'the jump host'} first. Answer any prompt that appears.`

    return 'Answer any prompt that appears.'
  })
  const again = () => void servers.link(server.id)
</script>

{#if link?.phase === 'connecting'}
  <div in:fade class="text-sm" role="status">
    <p class="flex items-center gap-2 font-medium"><Spinner />Connecting to {server.name}</p>
    <p class="mt-1 text-muted-foreground">{waiting}</p>
    <Button class="mt-3" variant="secondary" size="sm" onclick={() => void servers.unlink(server.id)}
      >Cancel</Button
    >
  </div>
{:else if link?.problem}
  {@const { title, text, fix } = link.problem}
  <div in:fade class="text-sm" role="alert">
    <p class="font-medium">{title}</p>
    <p class="mt-1 text-muted-foreground">{text}</p>
    <div class="mt-3 flex flex-wrap gap-2">
      <Button size="sm" onclick={again}>Try again</Button>
      {#if fix === 'trust'}<Button
          size="sm"
          variant="outline"
          onclick={async () => {
            if (await servers.trust(server.id)) again()
          }}>Review new {server.protocol === 'sftp' ? 'key' : 'certificate'}</Button
        >{/if}
      {#if fix === 'forget'}<Button
          size="sm"
          variant="outline"
          onclick={async () => {
            await servers.forget(server.id)
            again()
          }}>Enter another password</Button
        >{/if}
      <Button size="sm" variant="ghost" onclick={() => servers.editProfile(server.id)}
        >Edit server</Button
      >
    </div>
  </div>
{/if}
