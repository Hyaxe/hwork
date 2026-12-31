<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import Bot from '@lucide/svelte/icons/bot'
  import Edit from '@lucide/svelte/icons/square-pen'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import External from '@lucide/svelte/icons/arrow-up-right'
  import Shield from '@lucide/svelte/icons/shield'
  import Terminal from '@lucide/svelte/icons/square-terminal'
  import X from '@lucide/svelte/icons/x'
  import { listen } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { age, until } from '$lib/app/format'
  import Conversation from '$lib/chat/Conversation.svelte'
  import { provideChat } from '$lib/chat/context'
  import { Button, DropdownMenu, Empty, Spinner, Tip } from '$lib/ui'
  import { slide } from '$lib/ui/motion'
  import { serverChat as chat } from './chat.svelte'
  import { hasDesktop } from './protocols'
  import { servers } from './state.svelte'
  import type { Server } from './types'

  let { server }: { server: Server } = $props()
  provideChat(chat)

  let pane = $state(0)
  const desktop = $derived(hasDesktop(server))
  const levels = $derived(
    desktop
      ? ([
          { value: 'ask', label: 'Ask me', detail: 'Every picture and step waits for you' },
          { value: 'read', label: 'Can look', detail: 'Takes pictures, asks to click or type' },
          { value: 'write', label: 'Can control', detail: 'Clicks and types without asking' }
        ] as const)
      : ([
          { value: 'ask', label: 'Ask me', detail: 'Every command waits for you' },
          { value: 'read', label: 'Can read', detail: 'Reads the screen and files, asks to run' },
          { value: 'write', label: 'Can run commands', detail: 'Types and runs without asking' }
        ] as const)
  )
  const level = $derived(levels.find((l) => l.value === (chat.grant?.level ?? 'ask'))!)
  const open = $derived(
    [...servers.shells.values()].filter((s) => s.server === server.id && s.phase === 'live')
  )
  const used = $derived(open.find((s) => s.terminal === chat.terminal))

  onMount(() => {
    app.side = chat
    const stop = listen((frame: any) => {
      chat.update(frame)
      if (frame.event === 'servers') void chat.loadGrants()
    })
    return () => {
      stop()
      if (app.side === chat) app.side = null
      chat.leave()
    }
  })
  $effect(() => {
    void [servers.chats[server.id], chat.current?.archived]
    const { id } = server
    untrack(() => void chat.follow(id))
  })
</script>

{#snippet intro()}
  <div class="px-5 pt-10 text-center text-sm text-balance">
    <p class="font-medium">Work on {server.name} together</p>
    <p class="mt-1 text-muted-foreground">
      {#if desktop}
        It sees and uses the desktop beside it. {level.value === 'write'
          ? 'It clicks and types without asking until the access ends.'
          : 'You approve each click first.'} Use the desktop yourself to stop it.
      {:else}
        Commands run in a terminal you can watch and type in. {level.value === 'write'
          ? 'They run without asking until the access ends.'
          : 'You approve each one first.'}
      {/if}
    </p>
    {#if desktop}
      <p class="mt-2 text-muted-foreground">
        Its pictures go to the provider of the model with everything on the screen.
      </p>
    {/if}
  </div>
{/snippet}

{#snippet below()}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger
      class={[
        'flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
        level.value === 'write' ? 'text-waiting' : 'hover:text-foreground'
      ]}
      aria-label="Access to {server.name}: {level.label}"
      title={chat.grant ? 'Ends in ' + until(chat.grant.expires, app.now) : undefined}
      ><Shield class="size-3.5" />{level.label}</DropdownMenu.Trigger
    >
    <DropdownMenu.Content align="start" side="top" class="w-72">
      <DropdownMenu.Label>Access to {server.name}</DropdownMenu.Label>
      <DropdownMenu.RadioGroup
        value={level.value}
        onValueChange={(value) =>
          void chat.setGrant(
            { kind: 'servers', id: server.id },
            value === 'ask' ? null : (value as 'read' | 'write')
          )}
      >
        {#each levels as item (item.value)}
          <DropdownMenu.RadioItem value={item.value}
            ><span class="py-0.5"
              ><span class="block">{item.label}</span><span class="block text-xs text-muted-foreground"
                >{item.detail}</span
              ></span
            ></DropdownMenu.RadioItem
          >
        {/each}
      </DropdownMenu.RadioGroup>
      <p class="px-2 pt-1 pb-1.5 text-xs text-faint">
        {chat.grant ? 'Ends in ' + until(chat.grant.expires, app.now) + '.' : 'Access lasts one hour.'} Only
        this chat gets it.
      </p>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
  {#if !desktop}<DropdownMenu.Root>
      <DropdownMenu.Trigger
        class="ml-auto flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Terminal for its commands"
        ><Terminal class="size-3.5 shrink-0" /><span class="truncate"
          >{used ? servers.title(used.key) : 'Its own terminal'}</span
        ></DropdownMenu.Trigger
      >
      <DropdownMenu.Content align="end" side="top" class="w-64">
        <DropdownMenu.Label>Run commands in</DropdownMenu.Label>
        <DropdownMenu.RadioGroup value={used?.terminal ?? ''} onValueChange={(id) => void chat.use(id)}>
          <DropdownMenu.RadioItem value="">A terminal of its own</DropdownMenu.RadioItem>
          {#each open as shell (shell.key)}
            <DropdownMenu.RadioItem value={shell.terminal}
              ><span class="truncate">{servers.title(shell.key)}</span></DropdownMenu.RadioItem
            >
          {/each}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Root>{/if}
{/snippet}

<div
  bind:clientHeight={pane}
  style:--pane="{pane}px"
  class="flex min-h-0 grow flex-col"
  data-server-chat
>
  <header class="flex h-11 shrink-0 items-center gap-0.5 border-b pr-2 pl-2">
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        class="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Chats about {server.name}"
        ><Bot class="size-4 shrink-0 text-muted-foreground" /><span class="truncate"
          >{chat.thread?.history.length ? chat.thread.title : 'New chat'}</span
        ><Chevron class="size-3.5 shrink-0 text-faint" /></DropdownMenu.Trigger
      >
      <DropdownMenu.Content align="start" class="max-h-96 w-72 overflow-y-auto">
        <DropdownMenu.Label>Chats about {server.name}</DropdownMenu.Label>
        {#each chat.history as row (row.id)}
          <DropdownMenu.Item onSelect={() => void chat.open(row.id)}
            ><span class={['truncate', row.id === chat.selected && 'font-medium text-foreground']}
              >{row.title}</span
            ><span class="ml-auto shrink-0 pl-2 text-xs text-faint tabular"
              >{row.status === 'waiting'
                ? 'Needs you'
                : row.status === 'working'
                  ? 'Working'
                  : age(row.updated, app.now)}</span
            ></DropdownMenu.Item
          >
        {:else}<p class="px-2 pb-1.5 text-xs text-faint">
            Chats you start here are listed here.
          </p>{/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    <span class="grow"></span>
    <Tip text="New chat"
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label="New chat"
          onclick={() => void chat.create()}><Edit /></Button
        >{/snippet}</Tip
    >
    <Tip text="Open in Threads"
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label="Open in Threads"
          disabled={!chat.selected}
          onclick={() => void app.open(chat.selected)}><External /></Button
        >{/snippet}</Tip
    >
    <Tip text="Hide chat"
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label="Hide chat"
          onclick={() => servers.toggleChat()}><X /></Button
        >{/snippet}</Tip
    >
  </header>
  {#if !server.connected}
    <div transition:slide class="flex h-10 shrink-0 items-center gap-2 border-b pr-2 pl-4 text-sm">
      <span class="grow truncate text-muted-foreground">Not connected</span>
      <Button
        size="sm"
        variant="secondary"
        disabled={servers.connecting(server.id)}
        onclick={() => void servers.openServer(server.id)}
        >{servers.connecting(server.id) ? 'Connecting' : 'Connect'}</Button
      >
    </div>
  {/if}
  {#if chat.thread}
    <Conversation narrow {intro} {below} />
  {:else if chat.failure}
    <Empty title="The chat could not be opened" text={chat.failure}>
      <Button size="sm" onclick={() => void chat.follow(server.id)}>Try again</Button>
    </Empty>
  {:else}<div class="m-auto"><Spinner class="size-5" /></div>{/if}
</div>
