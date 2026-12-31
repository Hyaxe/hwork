<script lang="ts">
  import { onMount, tick, type Component } from 'svelte'
  import Back from '@lucide/svelte/icons/arrow-left'
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import Sliders from '@lucide/svelte/icons/sliders-horizontal'
  import Type from '@lucide/svelte/icons/a-large-small'
  import Bot from '@lucide/svelte/icons/bot'
  import Chart from '@lucide/svelte/icons/chart-no-axes-column'
  import Branch from '@lucide/svelte/icons/git-branch'
  import Keyboard from '@lucide/svelte/icons/keyboard'
  import Archive from '@lucide/svelte/icons/archive'
  import { Button } from '$lib/ui'
  import { app, type SettingsPage } from '$lib/app/app.svelte'
  import { fade, glide } from '$lib/ui/motion'
  import { find, pages } from './search'
  import { usage } from './usageView.svelte'
  import Folder from '@lucide/svelte/icons/folder'
  import Projects from './Projects.svelte'
  import General from './General.svelte'
  import Appearance from './Appearance.svelte'
  import Providers from './Providers.svelte'
  import Usage from './Usage.svelte'
  import GitAccounts from './GitAccounts.svelte'
  import Shortcuts from './Shortcuts.svelte'
  import Data from './Data.svelte'

  const icons: Record<SettingsPage, Component<any>> = {
    general: Sliders,
    projects: Folder,
    appearance: Type,
    providers: Bot,
    usage: Chart,
    git: Branch,
    shortcuts: Keyboard,
    data: Archive
  }
  const screens: Record<SettingsPage, Component> = {
    general: General,
    projects: Projects,
    appearance: Appearance,
    providers: Providers,
    usage: Usage,
    git: GitAccounts,
    shortcuts: Shortcuts,
    data: Data
  }

  let query = $state('')
  let index = $state(0)
  let input: HTMLInputElement
  let content: HTMLElement
  const page = $derived(pages.find((p) => p.id === app.settingsPage) ?? pages[0])
  const Screen = $derived(screens[page.id])
  const found = $derived(query.trim() ? find(query) : [])
  const close = () => (app.settingsPage = null)

  async function reveal(entry: (typeof found)[number]) {
    if (entry.view) usage.show(entry.view)
    app.settingsPage = entry.page
    await tick()
    // Pages that load data place their rows a moment later.
    for (let tries = 0; tries < 20; tries++) {
      const row = document.getElementById(entry.id)
      if (row) {
        row.scrollIntoView({ block: 'center' })
        row.animate(
          [{ backgroundColor: 'rgb(255 255 255 / 10%)' }, { backgroundColor: 'transparent' }],
          { duration: 1400, easing: 'ease-out' }
        )
        return
      }
      await new Promise((done) => setTimeout(done, 100))
    }
  }

  onMount(() => {
    const before = document.activeElement as HTMLElement | null
    // Usage has keys of one letter, which the search box would swallow.
    if (app.settingsPage === 'usage') content.focus()
    else input.focus()
    // Menus and dialogs close on Escape by themselves, so this looks before they are gone.
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || app.interactions.length || app.palette)
        return
      // The rest of hwork stays mounted behind this screen, and its lists do not count.
      const open = document.querySelectorAll(
        '[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[data-recording]'
      )
      if ([...open].some((element) => !element.closest('[inert]'))) return
      event.preventDefault()
      if (query) query = ''
      else close()
    }
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('keydown', key, true)
      before?.focus?.()
    }
  })
  $effect(() => {
    page.id
    content.scrollTop = 0
  })
</script>

<nav class="flex w-60 shrink-0 flex-col max-[1000px]:w-52" aria-label="Settings">
  <div class="flex h-11 shrink-0 items-center px-2">
    <Button variant="ghost" size="sm" class="gap-2 px-2 text-muted-foreground" onclick={close}
      ><Back />Back to hwork</Button
    >
  </div>
  <label class="mx-2 mb-2 flex h-8 shrink-0 items-center gap-2 rounded-md bg-muted px-2">
    <Search class="size-4 text-faint" />
    <input
      bind:this={input}
      bind:value={query}
      placeholder="Search settings"
      aria-label="Search settings"
      spellcheck="false"
      class="min-w-0 grow bg-transparent text-sm outline-none placeholder:text-faint"
      oninput={() => (index = 0)}
      onkeydown={(event) => {
        if (!found.length) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          index = (index + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length
        } else if (event.key === 'Enter') {
          event.preventDefault()
          void reveal(found[index])
        }
      }}
    />
    {#if query}<button
        transition:fade
        aria-label="Clear search"
        class="text-faint hover:text-foreground"
        onclick={() => ((query = ''), input.focus())}><X class="size-3.5" /></button
      >{/if}
  </label>
  <div class="min-h-0 grow overflow-y-auto px-2 pb-2" {@attach glide('[aria-current=page]')}>
    {#if query.trim()}
      {#each found as entry, i (entry.id)}
        <button
          class={[
            'flex w-full flex-col rounded-md px-2 py-1.5 text-left transition-colors',
            i === index ? 'bg-selected' : 'hover:bg-accent'
          ]}
          onclick={() => ((index = i), reveal(entry))}
        >
          <span class="text-sm">{entry.label}</span>
          <span class="text-xs text-muted-foreground"
            >{pages.find((p) => p.id === entry.page)!.label}</span
          >
        </button>
      {:else}<p class="px-2 py-3 text-sm text-muted-foreground">
          No setting matches “{query.trim()}”.
        </p>{/each}
    {:else}
      {#each pages as item (item.id)}
        {@const Icon = icons[item.id]}
        <button
          aria-current={page.id === item.id ? 'page' : undefined}
          class={[
            'mb-0.5 flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm transition-colors',
            page.id === item.id ? 'text-foreground' : 'text-secondary-foreground hover:bg-accent'
          ]}
          onclick={() => (app.settingsPage = item.id)}
          ><Icon class="size-4 text-muted-foreground" />{item.label}</button
        >
      {/each}
    {/if}
  </div>
</nav>

<div class="sheet flex min-w-0 grow flex-col">
  <main
    bind:this={content}
    class="min-h-0 grow overflow-y-auto overscroll-contain"
    tabindex="-1"
    style:outline="none"
    aria-label={page.label}
  >
    {#key page.id}
      <div
        class={[
          'arrive mx-auto px-8 pt-10 pb-16 max-[1000px]:px-6',
          page.id === 'usage' ? 'max-w-[1160px]' : 'max-w-[784px]'
        ]}
      >
        <header class="mb-7">
          <h1 class="text-[22px] leading-7 font-semibold tracking-[-0.015em]">{page.label}</h1>
          <p class="mt-1 text-sm text-muted-foreground">{page.text}</p>
        </header>
        <Screen />
      </div>
    {/key}
  </main>
</div>
