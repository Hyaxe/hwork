<script lang="ts">
  import Tree from '@lucide/svelte/icons/list-tree'
  import Activity from '@lucide/svelte/icons/activity'
  import Comment from '@lucide/svelte/icons/message-square-code'
  import Uppercase from '@lucide/svelte/icons/case-upper'
  import { onMount, tick, untrack } from 'svelte'
  import Play from '@lucide/svelte/icons/play'
  import Square from '@lucide/svelte/icons/square'
  import More from '@lucide/svelte/icons/ellipsis'
  import { app } from '$lib/app/app.svelte'
  import Format from '@lucide/svelte/icons/text-align-start'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Lock from '@lucide/svelte/icons/lock-keyhole'
  import { Button, DropdownMenu, Kbd, Tip, Select } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import EngineIcon from './EngineIcon.svelte'
  import Environment from './Production.svelte'
  import Results from './Results.svelte'
  import SqlEditor from './SqlEditor.svelte'
  import { format } from './format'
  import { databases, type QueryTab } from './state.svelte'
  import type { Profile } from './types'

  let { tab, profile }: { tab: QueryTab; profile: Profile } = $props()
  let editor = $state<SqlEditor>()
  let results = $state<Results>()
  let area = $state<HTMLElement>()
  let bar = $state<HTMLElement>()
  let dragging = $state(false)

  export const send = () => results?.send()

  $effect(() => {
    const focus = databases.focus
    if (!focus || Date.now() - focus.at > 1000) return
    if (focus.target === 'editor') requestAnimationFrame(() => editor?.focus())
    if (focus.target === 'param')
      void tick().then(() => {
        const input = [...(bar?.querySelectorAll<HTMLInputElement>('[data-param]') ?? [])].find(
          (i) => i.dataset.param === focus.name
        )
        input?.focus()
      })
  })
  $effect(() => {
    databases.insertText = (text) => editor?.insert(text)
    return () => (databases.insertText = null)
  })

  const clamp = (value: number) => Math.max(0.12, Math.min(0.85, value))
  function drag(event: PointerEvent) {
    event.preventDefault()
    dragging = true
    const box = area!.getBoundingClientRect()
    const move = (e: PointerEvent) => (tab.split = clamp((e.clientY - box.top) / box.height))
    window.addEventListener('pointermove', move)
    window.addEventListener(
      'pointerup',
      () => {
        dragging = false
        window.removeEventListener('pointermove', move)
      },
      { once: true }
    )
  }
  const session = $derived(databases.session(tab.connection))
  onMount(() => {
    const current = session
    if (!current || !tab.manual || !profile.unlocked || tab.running || tab.settling) return
    tab.settling = true
    void current
      .ask<boolean>('is-tab-in-transaction', { tabUid: tab.key })
      .then((open) => (tab.transaction = open))
      .catch((e) => app.error(e))
      .finally(() => (tab.settling = false))
  })
  const busy = $derived(!!tab.running || tab.settling)
  $effect(() => {
    const current = session
    if (!current || !profile.unlocked) return
    const schema = tab.schema
    void untrack(() => current.connect())
      .then(() => {
        if (current !== session) return
        if (!schema) tab.schema = databases.defaultSchema(current)
        else if (current.schema(schema)) return current.open(schema)
      })
      .catch((e) => app.error(e))
  })
</script>

<div class="flex h-full min-h-0 flex-col">
  <div class="flex h-11 shrink-0 items-center gap-1 border-b px-2">
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="sm"
            class="min-w-0 shrink text-foreground"
            aria-label="Connection: {profile.name}"
          >
            <EngineIcon engine={profile.engine} class="size-4 text-muted-foreground" /><span
              class="truncate">{profile.name}</span
            >
            <Environment environment={profile.environment} />
            {#if !profile.unlocked}<Lock class="size-3 text-faint" aria-label="Locked" />{/if}
            <Chevron class="size-3.5 text-faint" />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start" class="w-72">
        <DropdownMenu.Label>Run this query on</DropdownMenu.Label>
        {#each databases.profiles as item (item.id)}
          <DropdownMenu.Item
            disabled={busy || tab.transaction || tab.dirtyRows}
            onSelect={() => {
              if (item.id === tab.connection || tab.running) return
              if (session?.state === 'open')
                void databases.release(tab, session).catch((e) => app.error(e))
              tab.connection = item.id
              tab.saved = null
              tab.schema = ''
              tab.outcomes = []
            }}
            ><EngineIcon engine={item.engine} /><span class="truncate">{item.name}</span><Environment
              environment={item.environment}
              all
            />
            {#if item.id === tab.connection}<span transition:fade class="ml-auto text-xs text-faint"
                >current</span
              >{/if}</DropdownMenu.Item
          >
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>

    {#if session?.can.schemas && session.schemas.length}
      <Select
        aria-label="Schema"
        class="h-7 max-w-32 min-w-0 text-xs"
        disabled={busy || tab.transaction}
        options={session.schemas.map((s) => ({ value: s.name, label: s.name }))}
        bind:value={tab.schema}
      />
    {/if}
    <div class="ml-auto flex shrink-0 items-center gap-1">
      <Tip text="Format" keys="Shift Alt F">
        {#snippet children({ props })}<Button
            {...props}
            variant="ghost"
            size="icon-sm"
            aria-label="Format"
            onclick={() => (tab.sql = format(tab.sql))}><Format /></Button
          >{/snippet}
      </Tip>
      <Tip text={tab.saved ? (tab.modified ? 'Save changes' : 'Saved') : 'Save query'} keys="Ctrl S">
        {#snippet children({ props })}<Button
            {...props}
            variant="ghost"
            size="icon-sm"
            aria-label="Save query"
            disabled={!tab.sql.trim()}
            onclick={() =>
              tab.saved && !tab.modified
                ? (databases.dialog = { kind: 'save', tab })
                : databases.store(tab)}
            ><Bookmark
              class={tab.saved && !tab.modified ? 'fill-current text-foreground' : ''}
            /></Button
          >{/snippet}
      </Tip>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label="Query options"><More /></Button
            >{/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.Item disabled={busy} onSelect={() => databases.run(tab, { all: true })}
            ><Play />Run all<Kbd keys="Ctrl Shift Enter" /></DropdownMenu.Item
          >
          {#if session?.can.explain}<DropdownMenu.Item
              disabled={busy}
              onSelect={() => databases.run(tab, { explain: true })}
              ><Tree />Explain query</DropdownMenu.Item
            >{/if}
          {#if session?.can.explainAnalyze}<DropdownMenu.Item
              disabled={busy}
              onSelect={() => databases.run(tab, { explain: true, analyze: true })}
              ><Activity />Run and analyze</DropdownMenu.Item
            >{/if}
          <DropdownMenu.Separator />
          <DropdownMenu.Item onSelect={() => editor?.comment()}
            ><Comment />Toggle comment<Kbd keys="Ctrl /" /></DropdownMenu.Item
          >
          <DropdownMenu.Item onSelect={() => editor?.uppercase()}
            ><Uppercase />Uppercase keywords</DropdownMenu.Item
          >
          <DropdownMenu.Separator />
          <DropdownMenu.Label>Row limit</DropdownMenu.Label>
          {#each [100, 1000, 10000, 100000] as n (n)}
            <DropdownMenu.Item onSelect={() => (tab.limit = n)}
              >{n.toLocaleString('en')}{#if tab.limit === n}<span in:fade class="ml-auto text-faint"
                  >Current</span
                >{/if}</DropdownMenu.Item
            >
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      {#if tab.transaction}
        <span in:fade class="text-xs text-waiting">Transaction open</span>
        <Button disabled={busy} size="sm" variant="ghost" onclick={() => databases.settle(tab, false)}
          >Roll back</Button
        >
        <Button
          disabled={busy}
          size="sm"
          variant="secondary"
          onclick={() => databases.settle(tab, true)}>Commit</Button
        >
      {:else}
        <Button
          variant="ghost"
          size="sm"
          aria-label="Manual commit"
          aria-pressed={tab.manual}
          disabled={busy}
          class={tab.manual ? 'text-waiting' : ''}
          onclick={() => databases.switchMode(tab)}
          >{tab.manual ? 'Manual commit' : 'Auto commit'}</Button
        >
      {/if}
      {#if tab.running && session?.can.cancelQueries}
        <Tip text="Cancel" keys="Ctrl .">
          {#snippet children({ props })}<Button
              {...props}
              variant="secondary"
              size="sm"
              class="w-[92px]"
              onclick={() => databases.cancel(tab)}><Square class="size-3 fill-current" />Cancel</Button
            >{/snippet}
        </Tip>
      {:else}
        <Tip text="Run selection or statement at the cursor, all with Shift" keys="Ctrl ⏎">
          {#snippet children({ props })}<Button
              {...props}
              size="sm"
              class="w-[92px]"
              disabled={busy || !tab.sql.trim()}
              onclick={(e: MouseEvent) => databases.run(tab, { all: e.shiftKey })}
              ><Play class="size-3 fill-current" />Run</Button
            >{/snippet}
        </Tip>
      {/if}
    </div>
  </div>

  <div bind:this={area} class="flex min-h-0 grow flex-col">
    <div class="min-h-0 shrink-0" style:height="{tab.split * 100}%">
      <SqlEditor bind:this={editor} {tab} engine={profile.engine} />
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      role="separator"
      aria-label="Editor height"
      aria-orientation="horizontal"
      aria-valuenow={Math.round(tab.split * 100)}
      tabindex="0"
      class={[
        'relative z-10 h-px shrink-0 cursor-row-resize bg-border outline-none before:absolute before:inset-x-0 before:-top-1 before:h-2 hover:bg-ring focus-visible:bg-ring',
        dragging && 'bg-ring!'
      ]}
      onpointerdown={drag}
      ondblclick={() => (tab.split = 0.42)}
      onkeydown={(e) => {
        const step = { ArrowUp: -0.04, ArrowDown: 0.04 }[e.key]
        if (!step) return
        e.preventDefault()
        tab.split = clamp(tab.split + step)
      }}
    ></div>
    {#if tab.names.length}
      <form
        transition:fade
        bind:this={bar}
        class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-1.5"
        aria-label="Query parameters"
        onsubmit={(e) => {
          e.preventDefault()
          void databases.run(tab)
        }}
      >
        {#each tab.names as name (name)}
          <label
            animate:flip
            transition:slide
            class="flex items-center gap-2 font-mono font-[350] text-xs text-muted-foreground"
            >:{name}<input
              data-param={name}
              value={tab.params[name] ?? ''}
              oninput={(e) => (tab.params[name] = e.currentTarget.value)}
              placeholder="value"
              title="Numbers, true, false and NULL keep their type. Quote a value to send it as text."
              class="h-7 w-36 rounded-md bg-muted px-2 text-foreground shadow-[inset_0_0_0_1px_var(--input)] outline-none placeholder:text-faint focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
            /></label
          >
        {/each}
        <span class="ml-auto"><Kbd keys="⏎ runs" /></span>
        <button type="submit" class="sr-only">Run with these values</button>
      </form>
    {/if}
    <div class="relative min-h-0 grow">
      <Results bind:this={results} {tab} {profile} goto={(from, to) => editor?.goto(from, to)} />
    </div>
  </div>
</div>
{#if dragging}<div transition:fade class="fixed inset-0 z-50 cursor-row-resize"></div>{/if}
