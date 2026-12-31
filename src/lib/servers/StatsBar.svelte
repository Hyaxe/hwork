<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import Clock from '@lucide/svelte/icons/clock'
  import Cpu from '@lucide/svelte/icons/cpu'
  import Disk from '@lucide/svelte/icons/hard-drive'
  import Memory from '@lucide/svelte/icons/memory-stick'
  import User from '@lucide/svelte/icons/user'
  import { call, connection } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { Popover, Spinner } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { bytes } from './address'
  import { level, share, speed, uptime } from './stats'
  import type { Server, Stats, Usage } from './types'

  let { server }: { server: Server } = $props()
  let stats = $state.raw<Stats | null>(null)
  let unsupported = $state(false)
  let failed = $state(false)
  let visibility = $state<DocumentVisibilityState>('visible')

  /** The runtime stops sampling the server soon after the last window stops asking. */
  const watching = $derived(
    app.area === 'servers' && visibility === 'visible' && connection.state === 'open' && !unsupported
  )
  $effect(() => {
    if (!watching) return
    const { id } = server
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      let next = 2000
      try {
        const result = await call<Stats | { supported: false }>('servers', 'stats', { id })
        if (stopped) return
        failed = false
        if (!result.supported) return void (unsupported = true)
        stats = result
        if (result.cpu === null) next = 1000
      } catch {
        if (stopped) return
        failed = true
        next = 5000
      }
      timer = setTimeout(read, next)
    }
    void read()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  })

  const tones = { calm: 'text-secondary-foreground', high: 'text-waiting', full: 'text-destructive' }
  const fills = { calm: 'bg-muted-foreground', high: 'bg-waiting', full: 'bg-destructive' }
  const percent = (value: number | null) => (value === null ? '–' : Math.round(value) + '%')
  const people = $derived(
    stats?.users.map((user) => user.name + (user.count > 1 ? ` (x${user.count})` : '')).join(', ')
  )
</script>

<svelte:document bind:visibilityState={visibility} />

{#snippet trend(all: number[], width: number, height: number, step: number)}
  {@const values = all.slice(-Math.floor(width / step))}
  <!-- One bar per sample, newest at the right, on a fixed scale of 0 to 100%. -->
  <svg
    viewBox="0 0 {width} {height}"
    preserveAspectRatio="none"
    {height}
    style:width={step > 3 ? '100%' : width + 'px'}
    class="shrink-0 rounded-[2px] bg-input/50"
    aria-hidden="true"
  >
    {#each values as value, index (index)}
      {@const size = Math.max(1, (value / 100) * height)}
      <rect
        x={width - (values.length - index) * step}
        y={height - size}
        width={step - 1}
        height={size}
        class="fill-muted-foreground"
      />
    {/each}
  </svg>
{/snippet}

{#snippet meter(label: string, value: Usage, used: number)}
  <div>
    <div class="flex items-baseline gap-3">
      <span class="min-w-0 truncate">{label}</span>
      <span class="ml-auto shrink-0 text-muted-foreground"
        >{bytes(value.used)} of {bytes(value.total)}</span
      >
      <span class="w-9 shrink-0 text-right {tones[level(used)]}">{percent(used)}</span>
    </div>
    <div class="mt-1 h-[3px] overflow-hidden rounded-full bg-input">
      <div
        class="h-full rounded-full transition-[width] duration-(--panel) {fills[level(used)]}"
        style:width="{Math.min(100, used)}%"
      ></div>
    </div>
  </div>
{/snippet}

<div transition:slide class="shrink-0 border-t text-xs text-muted-foreground tabular">
  {#if stats}
    {@const memory = share(stats.memory)}
    <Popover.Root>
      <!-- What does not fit wraps out of sight as a whole. The details always have everything. -->
      <Popover.Trigger
        aria-label="Live stats of {server.name}"
        class={[
          'flex h-7 w-full flex-wrap items-center gap-x-4 overflow-clip px-3 text-left transition-opacity hover:bg-accent/50 [&>span]:flex [&>span]:h-7 [&>span]:items-center [&>span]:gap-1.5 [&>span]:whitespace-nowrap [&_svg]:shrink-0',
          failed && 'opacity-50'
        ]}
      >
        <span title="CPU"
          ><Cpu class="size-3.5" /><span class="w-8 {tones[level(stats.cpu ?? 0)]}"
            >{percent(stats.cpu)}</span
          >{@render trend(stats.history, 48, 14, 3)}</span
        >
        <span title="Memory"
          ><Memory class="size-3.5" /><span class={tones[level(memory)]}
            >{bytes(stats.memory.used)} / {bytes(stats.memory.total)}</span
          ></span
        >
        {#each stats.disks.slice(0, 1) as disk (disk.mount)}
          <span title="Disk {disk.mount}"
            ><Disk class="size-3.5" /><span class="font-mono">{disk.mount}</span><span
              class={tones[level(disk.percent)]}>{disk.percent}%</span
            ></span
          >
        {/each}
        <span title="Upload"
          ><ArrowUp class="size-3.5" /><span class="min-w-15 text-secondary-foreground"
            >{speed(stats.network.up)}</span
          ></span
        >
        <span title="Download"
          ><ArrowDown class="size-3.5" /><span class="min-w-15 text-secondary-foreground"
            >{speed(stats.network.down)}</span
          ></span
        >
        <span title="Uptime"><Clock class="size-3.5" />{uptime(stats.uptime)}</span>
        {#if people}<span title="Signed-in users"
            ><User class="size-3.5" /><span class="max-w-40 truncate">{people}</span></span
          >{/if}
        {#each stats.disks.slice(1) as disk (disk.mount)}
          <span title="Disk {disk.mount}"
            ><span class="max-w-40 truncate font-mono">{disk.mount}</span><span
              class={tones[level(disk.percent)]}>{disk.percent}%</span
            ></span
          >
        {/each}
      </Popover.Trigger>
      <Popover.Content align="start" side="top" class="w-[360px] max-w-[calc(100vw-24px)] p-0">
        <div class="max-h-[60vh] overflow-y-auto p-4 text-xs tabular">
          <h2 class="truncate text-sm font-semibold select-text">{stats.host || server.name}</h2>
          <p class="mt-0.5 text-muted-foreground">
            Up {uptime(stats.uptime)}{stats.cores
              ? `, ${stats.cores} ${stats.cores === 1 ? 'core' : 'cores'}`
              : ''}
          </p>
          <div class="mt-4 flex items-baseline">
            <span>CPU</span>
            <span class="ml-auto {tones[level(stats.cpu ?? 0)]}">{percent(stats.cpu)}</span>
          </div>
          <div class="mt-1">{@render trend(stats.history, 300, 32, 5)}</div>
          <div class="mt-4 space-y-3">
            {@render meter('Memory', stats.memory, memory)}
            {#if stats.swap}{@render meter('Swap', stats.swap, share(stats.swap))}{/if}
            {#each stats.disks as disk (disk.mount)}
              {@render meter(disk.mount, disk, disk.percent)}
            {/each}
          </div>
          <dl
            class="mt-4 grid grid-cols-[7rem_minmax(0,1fr)] gap-y-1.5 border-t pt-3 [&_dt]:text-muted-foreground"
          >
            <dt>Upload</dt>
            <dd>{speed(stats.network.up)}, {bytes(stats.network.sent)} in total</dd>
            <dt>Download</dt>
            <dd>{speed(stats.network.down)}, {bytes(stats.network.received)} in total</dd>
            {#if stats.load.length}<dt>Load average</dt>
              <dd>{stats.load.map((value) => value.toFixed(2)).join('  ')}</dd>{/if}
            {#if people}<dt>Signed in</dt>
              <dd class="break-words">{people}</dd>{/if}
          </dl>
        </div>
      </Popover.Content>
    </Popover.Root>
  {:else}
    <p in:fade class="flex h-7 items-center gap-2 px-3">
      {#if unsupported}Live stats need a Linux server with a normal shell.
      {:else if failed}Live stats could not be read. Trying again.
      {:else}<Spinner class="size-3" />Reading live stats{/if}
    </p>
  {/if}
</div>
