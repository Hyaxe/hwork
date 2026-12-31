<script lang="ts">
  import type { Snippet } from 'svelte'
  import Check from '@lucide/svelte/icons/check'
  import Clipboard from '@lucide/svelte/icons/clipboard'
  import Copy from '@lucide/svelte/icons/copy'
  import Down from '@lucide/svelte/icons/chevron-down'
  import Eraser from '@lucide/svelte/icons/eraser'
  import Message from '@lucide/svelte/icons/message-square-plus'
  import Search from '@lucide/svelte/icons/search'
  import Up from '@lucide/svelte/icons/chevron-up'
  import X from '@lucide/svelte/icons/x'
  import { Button, ContextMenu, Kbd } from '$lib/ui'
  import type { TerminalCore } from './core.svelte'
  import { prefs } from './prefs.svelte'
  import { attachToChat } from '$lib/chat/attach'

  let {
    core,
    label,
    menu
  }: {
    core: TerminalCore
    /** Name of output attached to the chat, such as the server's. */
    label: string
    /** Extra context menu items from the screen around the terminal. */
    menu?: Snippet
  } = $props()
  /** The selection actions stay out of the half where the selection ended. */
  let low = $state(false)
  let input = $state<HTMLInputElement | null>(null)

  function display(host: HTMLElement) {
    $effect(() => {
      const shown = core
      void shown.mount(host)
      return () => shown.unmount(host)
    })
  }
  $effect(() => {
    void prefs.size
    core.fit()
  })
  $effect(() => {
    if (core.searching) input?.select()
  })
  function share() {
    void attachToChat({ kind: 'terminal', title: label, lang: 'text', text: core.excerpt() })
  }
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger class="relative flex h-full min-h-0 w-full min-w-0 flex-col bg-well select-auto">
    <div
      class="min-h-0 grow overflow-hidden pt-1.5 pl-3"
      data-terminal
      role="presentation"
      oncontextmenucapture={(event) => {
        // Programs such as tmux get their own right click; Shift brings the menu back.
        if (core.mouse && !event.shiftKey) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onpointerup={(event) => {
        const area = event.currentTarget.getBoundingClientRect()
        low = event.clientY < area.top + area.height / 2
      }}
      {@attach display}
    ></div>
    {#if core.searching}
      <form
        class="surface-float absolute top-2 right-4 z-10 flex h-9 items-center gap-0.5 rounded-lg pr-1 pl-2.5"
        onsubmit={(event) => {
          event.preventDefault()
          core.find()
        }}
      >
        <Search class="size-3.5 text-faint" />
        <input
          bind:this={input}
          bind:value={core.query}
          class="w-40 bg-transparent px-2 text-sm outline-none placeholder:text-faint"
          placeholder="Find in terminal"
          aria-label="Find in terminal"
          spellcheck="false"
          oninput={() => core.find(false, true)}
          onkeydown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') core.closeSearch()
            if (event.key === 'Enter' && event.shiftKey) {
              event.preventDefault()
              core.find(true)
            }
          }}
        />
        <span class="min-w-12 px-1 text-right text-xs text-muted-foreground tabular" aria-live="polite">
          {core.query
            ? core.results.count
              ? `${core.results.index + 1} of ${core.results.count}`
              : 'None'
            : ''}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Previous match"
          onclick={() => core.find(true)}><Up /></Button
        >
        <Button variant="ghost" size="icon-xs" aria-label="Next match" onclick={() => core.find()}
          ><Down /></Button
        >
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Close search"
          onclick={() => core.closeSearch()}><X /></Button
        >
      </form>
    {:else if core.selected}
      <div
        class={[
          'surface-float absolute right-4 z-10 flex animate-in items-center gap-0.5 rounded-lg p-1 duration-120 fade-in-0',
          low ? 'bottom-3' : 'top-2'
        ]}
      >
        <Button variant="ghost" size="xs" onclick={() => (void core.copy(), core.focus())}
          ><Copy />Copy</Button
        >
        <Button variant="ghost" size="xs" onclick={share}><Message />Send to chat</Button>
      </div>
    {/if}
  </ContextMenu.Trigger>
  <ContextMenu.Content
    class="w-60"
    onCloseAutoFocus={(event) => {
      event.preventDefault()
      if (!core.searching) core.focus()
    }}
  >
    <ContextMenu.Item disabled={!core.selected} onSelect={() => void core.copy()}
      ><Copy />Copy<span class="ml-auto"><Kbd keys="Ctrl Shift C" /></span></ContextMenu.Item
    >
    <ContextMenu.Item disabled={!core.live} onSelect={() => void core.paste()}
      ><Clipboard />Paste<span class="ml-auto"><Kbd keys="Ctrl Shift V" /></span></ContextMenu.Item
    >
    <ContextMenu.Item onSelect={share}
      ><Message />{core.selected ? 'Send selection to chat' : 'Send screen to chat'}</ContextMenu.Item
    >
    <ContextMenu.Separator />
    <ContextMenu.Item onSelect={() => (core.searching = true)}
      ><Search />Find<span class="ml-auto"><Kbd keys="Ctrl Shift F" /></span></ContextMenu.Item
    >
    <ContextMenu.Item onSelect={() => core.clear()}><Eraser />Clear scrollback</ContextMenu.Item>
    {@render menu?.()}
    <ContextMenu.Separator />
    <ContextMenu.Item onSelect={() => prefs.toggleCopy()}>
      {#if prefs.copyOnSelect}<Check class="text-foreground!" />{:else}<span class="size-4"
        ></span>{/if}Copy when selecting
    </ContextMenu.Item>
    <ContextMenu.Item onSelect={() => prefs.toggleTint()}>
      {#if prefs.tint}<Check class="text-foreground!" />{:else}<span class="size-4"></span>{/if}Colour
      plain output
    </ContextMenu.Item>
  </ContextMenu.Content>
</ContextMenu.Root>
