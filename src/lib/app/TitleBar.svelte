<script lang="ts">
  import Search from '@lucide/svelte/icons/search'
  import PanelLeft from '@lucide/svelte/icons/panel-left'
  import { Button, Kbd, Tip } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { app } from './app.svelte'

  /** The search box sits in the middle of the window and gives way to a wide sidebar. */
  const side = $derived(app.sidebarOpen && !app.settingsPage ? app.sidebarWidth : 150)
  const toggle = $derived(app.sidebarOpen ? 'Hide sidebar' : 'Show sidebar')
</script>

<!-- The desktop window has no other title bar: Electron draws its buttons over the right end. -->
<header class="drag window-controls relative flex h-10 shrink-0 items-center select-none">
  <div
    class="flex min-w-0 items-center gap-2 pr-2 pl-4"
    style:width={app.sidebarOpen ? app.sidebarWidth + 'px' : undefined}
  >
    <img src="/hwork.svg" alt="hwork" class="h-[15px]" draggable="false" />
    {#if !app.settingsPage}
      <span transition:fade class={['no-drag flex', app.sidebarOpen && 'ml-auto']}>
        <Tip text={toggle} keys={preferences.keys('sidebar')}>
          {#snippet children({ props })}
            <Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label={toggle}
              onclick={() => (app.sidebarOpen = !app.sidebarOpen)}><PanelLeft /></Button
            >
          {/snippet}
        </Tip>
      </span>
    {/if}
  </div>
  <button
    class="no-drag absolute left-1/2 flex h-7 min-w-8 -translate-x-1/2 overflow-hidden items-center gap-2 rounded-lg bg-muted pr-1.5 pl-2.5 text-xs text-muted-foreground shadow-lit hover:bg-accent hover:text-foreground"
    style:width="min(360px, calc(100vw - {side * 2 + 24}px))"
    aria-label="Search everything"
    onclick={() => (app.palette = true)}
  >
    <Search class="size-3.5" /><span class="grow truncate text-left">Search everything</span>
    {#if preferences.keys('palette')}<Kbd keys={preferences.keys('palette')} />{/if}
  </button>
</header>
