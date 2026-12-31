<script lang="ts">
  import { onMount } from 'svelte'
  import { Tooltip } from 'bits-ui'
  import Messages from '@lucide/svelte/icons/messages-square'
  import Server from '@lucide/svelte/icons/server'
  import Database from '@lucide/svelte/icons/database'
  import { Button, Empty, Spinner, Tip } from '$lib/ui'
  import { cover, fade, glide, panel, rise } from '$lib/ui/motion'
  import { preferences } from '$lib/settings/preferences.svelte'
  import ThreadView from '$lib/chat/ThreadView.svelte'
  import { app, connection } from './app.svelte'
  import ThreadList from './ThreadList.svelte'
  import StatusBar from './StatusBar.svelte'
  import TitleBar from './TitleBar.svelte'
  import Lazy from './Lazy.svelte'
  import Resize from './Resize.svelte'
  import Overlays from './overlays/Overlays.svelte'
  import { handleShortcut, handleTabShortcut } from './shortcuts'
  import type { Area } from './types'

  const areas: { id: Area; label: string; icon: typeof Server }[] = [
    { id: 'threads', label: 'Threads', icon: Messages },
    { id: 'servers', label: 'Servers', icon: Server },
    { id: 'databases', label: 'Databases', icon: Database }
  ]
  /** Areas mount on first visit and stay mounted, so tabs and terminals survive. */
  let visited = $state<Record<string, boolean>>({ threads: true })
  $effect(() => {
    visited[app.area] = true
  })
  onMount(() => {
    preferences.apply()
    if (navigator.userAgent.includes('Electron')) document.documentElement.classList.add('desktop')
    void app.start()
    return app.listen()
  })
</script>

<svelte:window onkeydown={handleShortcut} onkeydowncapture={handleTabShortcut} />

<Tooltip.Provider delayDuration={350} skipDelayDuration={200}>
  {#if app.failure}
    <main class="flex h-dvh">
      <Empty title="hwork could not start" text={app.failure}>
        <Button onclick={() => location.reload()}>Try again</Button>
      </Empty>
    </main>
  {:else if !app.ready}
    <main class="grid h-dvh place-items-center" aria-busy="true"><Spinner class="size-5" /></main>
  {:else}
    <div class="arrive backdrop flex h-dvh flex-col">
      <TitleBar />
      <div class="relative min-h-0 grow">
        <div
          class="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_30px]"
          inert={!!app.settingsPage}
        >
          <div class="flex min-h-0 overflow-clip">
            {#if app.sidebarOpen}
              <aside
                transition:panel={{ side: 'left' }}
                class="relative flex shrink-0 flex-col"
                style:width="{app.sidebarWidth}px"
              >
                <nav
                  aria-label="Areas"
                  class="mx-2 mb-2 flex shrink-0 gap-0.5 rounded-lg bg-well p-0.5 shadow-[inset_0_0_0_1px_var(--border)]"
                  {@attach glide('[aria-current=page]')}
                >
                  {#each areas as area (area.id)}
                    <Tip text={area.label} keys={preferences.keys(area.id)}>
                      {#snippet children({ props })}
                        <button
                          {...props}
                          aria-current={app.area === area.id ? 'page' : undefined}
                          onclick={() => app.go(area.id)}
                          class={[
                            'flex h-7 min-w-0 flex-auto items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                            app.area === area.id
                              ? 'text-foreground'
                              : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                          ]}
                          ><span class="truncate">{area.label}</span><span class="relative order-first"
                            ><area.icon
                              class="size-3.5"
                            />{#if area.id === 'threads' && app.waitingCount && app.area !== 'threads'}<span
                                transition:fade
                                class="absolute -top-1 -right-1 size-2 rounded-full border-[1.5px] border-well bg-waiting"
                                aria-label="{app.waitingCount} waiting"
                              ></span>{/if}</span
                          ></button
                        >
                      {/snippet}
                    </Tip>
                  {/each}
                </nav>
                <div class="relative min-h-0 grow">
                  <div class="stage flex-col" inert={app.area !== 'threads'}>
                    <ThreadList />
                  </div>
                  {#if visited.servers}
                    <div class="stage flex-col" inert={app.area !== 'servers'}>
                      <Lazy load={() => import('$lib/servers/ServersSidebar.svelte')} />
                    </div>
                  {/if}
                  {#if visited.databases}
                    <div class="stage flex-col" inert={app.area !== 'databases'}>
                      <Lazy load={() => import('$lib/databases/DatabasesSidebar.svelte')} />
                    </div>
                  {/if}
                </div>
                <Resize
                  bind:width={app.sidebarWidth}
                  min={240}
                  max={420}
                  side="right"
                  label="Sidebar width"
                  done={() => app.remember()}
                />
              </aside>
            {/if}
            <main class={['sheet relative min-w-0 grow', !app.sidebarOpen && 'ml-1.5']}>
              <div class="stage" inert={app.area !== 'threads'}><ThreadView /></div>
              {#if visited.servers}
                <div class="stage" inert={app.area !== 'servers'}>
                  <Lazy load={() => import('$lib/servers/ServersMain.svelte')} />
                </div>
              {/if}
              {#if visited.databases}
                <div class="stage" inert={app.area !== 'databases'}>
                  <Lazy load={() => import('$lib/databases/DatabasesMain.svelte')} />
                </div>
              {/if}
            </main>
          </div>
          <StatusBar />
        </div>
        {#if app.settingsPage}
          <div transition:cover class="backdrop absolute inset-0 z-30 flex pb-1.5">
            <Lazy load={() => import('$lib/settings/SettingsScreen.svelte')} />
          </div>
        {/if}
      </div>
    </div>
    {#if connection.state === 'lost'}
      <div
        role="status"
        transition:rise={{ y: -12 }}
        class="surface-float fixed top-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg px-3 py-2 text-sm"
      >
        <Spinner class="text-waiting" />Reconnecting to hwork
      </div>
    {/if}
  {/if}
  <Overlays />
</Tooltip.Provider>
