<script lang="ts">
  import { onMount } from 'svelte'
  import Bot from '@lucide/svelte/icons/bot'
  import Monitor from '@lucide/svelte/icons/monitor'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { Button, Empty, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import Link from './Link.svelte'
  import { Desktop } from './desktop.svelte'
  import { explainEnd } from './problems'
  import { servers } from './state.svelte'
  import type { Server } from './types'

  let { server }: { server: Server } = $props()
  let room = $state<HTMLElement>()
  let canvas = $state<HTMLCanvasElement>()
  let keyboard = $state<HTMLTextAreaElement>()
  let desktop = $state.raw<Desktop>()
  let space = $state({ width: 0, height: 0, ratio: 1 })
  let full = $state(false)
  let hint = $state(false)

  /** Never larger than it is, and smaller when the server does not take the size of the pane. */
  const shown = $derived.by(() => {
    const width = (desktop?.width ?? 0) / space.ratio
    const height = (desktop?.height ?? 0) / space.ratio
    const fit = Math.min(1, space.width / (width || 1), space.height / (height || 1))
    return { width: width * fit, height: height * fit }
  })

  /** The chat to tell about: the one that acts before one that only looks. */
  const guest = $derived(
    ['using', 'asking', 'looking', 'stopped']
      .map((state) => server.chats.find((chat) => chat.state === state))
      .find(Boolean)
  )
  const title = $derived(app.rows.find((row) => row.id === guest?.thread)?.title)
  const does = {
    using: 'is using this desktop',
    asking: 'waits for your answer',
    looking: 'can see this desktop',
    stopped: 'stopped. Write to it to go on'
  }
  const spot = $derived(desktop?.live ? guest?.spot : null)
  const takeOver = () => call('servers', 'takeover', { id: server.id }).catch((e) => app.error(e))

  onMount(() => {
    let timer: ReturnType<typeof setTimeout>
    const observer = new ResizeObserver(() => {
      space = { width: room!.clientWidth, height: room!.clientHeight, ratio: devicePixelRatio }
      clearTimeout(timer)
      timer = setTimeout(() => desktop?.fit(), 250)
    })
    observer.observe(room!)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  })
  $effect(() => {
    if (!server.connected || !canvas || !keyboard || !room) return
    const id = server.id
    const next = new Desktop(id, { canvas, room, keyboard }, (reason) => {
      if (reason) servers.endings.set(id, explainEnd(reason))
    })
    desktop = servers.desktop = next
    next.focus()
    return () => {
      next.close()
      desktop = undefined
      if (servers.desktop === next) servers.desktop = undefined
    }
  })
  $effect(() => {
    if (!full) return
    hint = true
    const timer = setTimeout(() => (hint = false), 4000)
    return () => clearTimeout(timer)
  })
</script>

<svelte:document onfullscreenchange={() => (full = !!room && document.fullscreenElement === room)} />

<div
  bind:this={room}
  data-desktop
  class="relative flex min-w-0 grow items-center justify-center overflow-hidden bg-well"
>
  {#if server.connected}
    <canvas
      bind:this={canvas}
      class={['shrink-0', !desktop?.live && 'invisible']}
      style:width="{shown.width}px"
      style:height="{shown.height}px"
      style:cursor={desktop?.cursor}
      aria-label="Desktop of {server.name}"
      onpointerdown={desktop?.press}
      onpointermove={desktop?.drag}
      onpointerup={desktop?.release}
      onwheel={desktop?.wheel}
      oncontextmenu={(event) => event.preventDefault()}
    ></canvas>
    <!-- Takes the keys and the clipboard, which a canvas does not get. -->
    <textarea
      bind:this={keyboard}
      class="pointer-events-none absolute top-0 left-0 size-px resize-none opacity-0"
      aria-label="Keyboard of {server.name}"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      onkeydown={desktop?.key}
      onkeyup={desktop?.key}
      onpaste={desktop?.paste}
      onblur={desktop?.blur}
      oninput={(event) => (event.currentTarget.value = '')}
    ></textarea>
    {#if !desktop?.live}<div in:fade class="absolute"><Spinner class="size-5" /></div>{/if}
    {#if spot && desktop}
      <!-- The server does not draw a pointer, so this says where the chat acts. -->
      <span
        transition:fade
        class="pointer-events-none absolute size-8 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_2px_#000a,inset_0_0_0_2px_#000a]"
        style:left="calc(50% + {((spot.x + 0.5) / desktop.width - 0.5) * shown.width}px)"
        style:top="calc(50% + {((spot.y + 0.5) / desktop.height - 0.5) * shown.height}px)"
        data-spot
      ></span>
    {/if}
    {#if guest}
      <!-- Over the picture: a bar of its own would change the size of the desktop under the chat. -->
      <div
        transition:fade
        class="surface-float absolute top-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-md py-1.5 pr-1.5 pl-3 text-sm"
        role="status"
        title={guest.state === 'using' ? 'Clicking or typing on the desktop stops it too' : undefined}
      >
        <Bot class="size-4 shrink-0 text-muted-foreground" />
        <span class="min-w-0 truncate py-0.5 pr-1.5"
          ><span class="font-medium">{title ? `“${title}”` : 'A chat'}</span>
          {does[guest.state]}</span
        >
        {#if guest.state !== 'stopped'}<Button size="xs" variant="secondary" onclick={takeOver}
            >Stop</Button
          >{/if}
      </div>
    {/if}
    {#if full && hint}
      <p
        transition:fade
        class="surface-float pointer-events-none absolute top-16 rounded-md px-3 py-2 text-sm"
        role="status"
      >
        Hold Esc to leave full screen
      </p>
    {/if}
  {:else if servers.links.has(server.id)}
    <div in:fade class="max-w-md p-6"><Link {server} /></div>
  {:else}
    {@const ending = servers.endings.get(server.id)}
    <Empty
      icon={Monitor}
      title={ending?.title ?? 'Not connected'}
      text={ending?.text ?? `Connect to see the desktop of ${server.name}.`}
    >
      <Button size="sm" onclick={() => void servers.link(server.id)}>Connect</Button>
    </Empty>
  {/if}
</div>
