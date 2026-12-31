<script lang="ts">
  import { flip, pop, rise, slide } from '$lib/ui/motion'
  import { tick, untrack, type Snippet as Snippet_ } from 'svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import Up from '@lucide/svelte/icons/arrow-up'
  import Square from '@lucide/svelte/icons/square'
  import Image from '@lucide/svelte/icons/image'
  import At from '@lucide/svelte/icons/at-sign'
  import Slash from '@lucide/svelte/icons/slash'
  import Network from '@lucide/svelte/icons/network'
  import Clock from '@lucide/svelte/icons/calendar-clock'
  import Map from '@lucide/svelte/icons/map'
  import Hand from '@lucide/svelte/icons/hand'
  import Pencil from '@lucide/svelte/icons/pencil-line'
  import Unlock from '@lucide/svelte/icons/lock-open'
  import Folder from '@lucide/svelte/icons/folder'
  import File from '@lucide/svelte/icons/file'
  import Server from '@lucide/svelte/icons/server'
  import Database from '@lucide/svelte/icons/database'
  import Branch from '@lucide/svelte/icons/git-branch'
  import Learn from '@lucide/svelte/icons/graduation-cap'
  import X from '@lucide/svelte/icons/x'
  import Bolt from '@lucide/svelte/icons/zap'
  import { Button, DropdownMenu, Popover, Tip } from '$lib/ui'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { compact } from '$lib/app/format'
  import { preferences } from '$lib/settings/preferences.svelte'
  import type { Access, ItemOf } from '$lib/app/types'
  import { insertSuggestion, suggestionAt } from './composer'
  import { useChat } from './context'
  import { compose, summary, unpack, type Snippet } from './snippet'
  import SnippetCard from './SnippetCard.svelte'
  import ProjectMark from '$lib/app/ProjectMark.svelte'
  import ModelPicker from './ModelPicker.svelte'
  import ProjectPicker from './ProjectPicker.svelte'
  import PlanCard from './PlanCard.svelte'
  import RequestCard from './RequestCard.svelte'
  import ResourceMenu from './ResourceMenu.svelte'

  let {
    branch = '',
    below
  }: {
    branch?: string
    /** Replaces the row with the project and its resources. */
    below?: Snippet_
  } = $props()

  const chat = useChat()
  /** Beside a server, what counts is the access to that server, chosen below the message. */
  const beside = chat !== app
  const server = $derived(
    app.resources.find((r) => r.kind === 'servers' && r.id === chat.current?.server)
  )

  type Attachment = { id: string; name: string; preview?: string }
  type Suggestion = { icon: typeof File; label: string; detail?: string; run: () => string | void }

  const thread = $derived(chat.thread!)
  /** The composer is keyed by thread. Work that finishes after a switch must still reach this one. */
  const threadId = untrack(() => chat.thread!.id)
  const settings = $derived(thread.settings)
  const draft = untrack(() => unpack(chat.thread!.draft ?? ''))
  let value = $state(draft.text)
  /** Text attached from a terminal, a file or a database. It travels inside the message. */
  let snippets = $state<(Snippet & { id: number })[]>([])
  let nextSnippet = 0
  take(draft.snippets)
  let input = $state<HTMLTextAreaElement>()
  let picker = $state<ModelPicker>()
  let attachments = $state<Attachment[]>([])
  let dropping = $state(false)
  let busy = $state(false)
  let range = $state<ReturnType<typeof suggestionAt>>()
  let suggestions = $state<Suggestion[]>([])
  let index = $state(0)
  let ticket = 0
  let saveTimer: ReturnType<typeof setTimeout>
  let unsaved: string | null = null

  const running = $derived(chat.running)
  const request = $derived(thread.requests[0])
  const plan = $derived(running?.items.findLast((i) => i.kind === 'plan') as ItemOf<'plan'> | undefined)
  const model = $derived(
    chat.provider?.models.find((m) => m.id === (settings.model || chat.provider?.default))
  )
  const efforts = $derived(model?.efforts ?? [])
  const context = $derived(
    thread.context?.size
      ? Math.min(100, Math.round((thread.context.used / thread.context.size) * 100))
      : null
  )
  /** Subagents, tutors and chats about a server have no Learn mode. */
  const canLearn = $derived(!beside && !chat.current?.owner && !chat.current?.server)
  const toggleLearn = () => chat.act('learn', { value: !thread.learn }, threadId)
  const ready = $derived(!!value.trim() || attachments.length > 0 || snippets.length > 0)

  const modes: { id: Access; label: string; detail: string; icon: typeof File }[] = [
    { id: 'plan', label: 'Plan', detail: 'Reads and proposes. Changes nothing.', icon: Map },
    { id: 'ask', label: 'Ask first', detail: 'Asks before edits and commands.', icon: Hand },
    {
      id: 'edits',
      label: 'Auto edit',
      detail: 'Edits files. Asks before risky commands.',
      icon: Pencil
    },
    { id: 'full', label: 'Full access', detail: 'Runs anything without asking.', icon: Unlock }
  ]
  const mode = $derived(modes.find((m) => m.id === settings.access) ?? modes[1])

  $effect(() => {
    void call('workspace', 'attachments', { id: threadId, op: 'list' }).then(
      (list) => (attachments = list),
      () => {}
    )
    return flush
  })
  $effect(() => {
    void value
    if (!input) return
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, 320) + 'px'
  })
  $effect(() => {
    const insertion = chat.insertion
    if (!insertion) return
    untrack(() => {
      add(insertion.text)
      chat.insertion = null
      save()
      void tick().then(() => {
        input?.focus()
        input?.setSelectionRange(value.length, value.length)
        if (input) input.scrollTop = input.scrollHeight
      })
    })
  })

  function take(list: Snippet[]) {
    snippets.push(...list.map((snippet) => ({ ...snippet, id: nextSnippet++ })))
  }
  /** Adds a message or part of one: snippets become cards and the rest joins what is typed. */
  function add(message: string) {
    const { text, snippets: list } = unpack(message)
    take(list)
    if (text) value = value.trim() ? value.trimEnd() + '\n\n' + text : text
  }
  function save() {
    unsaved = compose(value, snippets)
    thread.draft = unsaved
    clearTimeout(saveTimer)
    saveTimer = setTimeout(flush, 350)
    // The sidebar shows a thread from its first character and drops it again when it is emptied.
    const row = app.rows.find((r) => r.id === threadId)
    const stage = unsaved.trim() || attachments.length ? 'draft' : 'blank'
    if (row?.stage && row.stage !== stage) {
      row.stage = stage
      flush()
    }
  }
  function flush() {
    clearTimeout(saveTimer)
    if (unsaved === null) return
    void call('workspace', 'draft', { id: threadId, value: unsaved }).catch(() => {})
    unsaved = null
  }

  const commands: Suggestion[] = [
    {
      icon: Bolt,
      label: 'model',
      detail: 'Choose a model',
      run: () => void setTimeout(() => picker?.show())
    },
    ...modes.map((m) => ({
      icon: m.icon,
      label: m.label.toLowerCase().replace(' ', '-'),
      detail: m.detail,
      run: () => void chat.configure({ access: m.id })
    })),
    {
      icon: Learn,
      label: 'learn',
      detail: 'Decide yourself, with a tutor and a quiz',
      run: () => void toggleLearn()
    },
    {
      icon: Branch,
      label: 'changes',
      detail: 'Review file changes',
      run: () => void (app.panelTab = 'changes')
    },
    {
      icon: Server,
      label: 'resources',
      detail: 'Give this chat a server or database',
      run: () => void (app.panelTab = 'resources')
    },
    {
      icon: Plus,
      label: 'new',
      detail: 'Start another thread here',
      run: () => void chat.create(thread.folder)
    }
  ]

  async function suggest() {
    const found = input ? suggestionAt(value, input.selectionStart) : undefined
    const current = ++ticket
    range = found
    index = 0
    if (!found) return (suggestions = [])
    if (found.kind === '/') {
      suggestions = (beside ? commands.filter((c) => /^(model|new)$/.test(c.label)) : commands).filter(
        (c) => c.label.includes(found.query.toLowerCase()) && (c.label !== 'learn' || canLearn)
      )
      return
    }
    const query = found.query.toLowerCase()
    const resources: Suggestion[] = app.resources
      .filter((r) => r.name.toLowerCase().includes(query))
      .slice(0, 4)
      .map((r) => ({
        icon: r.kind === 'servers' ? Server : Database,
        label: r.name,
        detail: r.environment === 'production' ? 'production' : r.detail,
        run: () => '@' + (/\s/.test(r.name) ? '"' + r.name + '"' : r.name)
      }))
    suggestions = resources
    if (!thread.folder) return
    const list = await call('files', 'search', { folder: thread.folder, query: found.query }).catch(
      () => ({ items: [] })
    )
    if (current !== ticket) return
    suggestions = [
      ...list.items.slice(0, 8).map((f: { name: string; path: string; directory?: boolean }) => ({
        icon: f.directory ? Folder : File,
        label: f.name,
        detail: f.path === f.name ? '' : f.path.slice(0, -f.name.length - 1),
        run: () => '@' + (/\s/.test(f.path) ? '"' + f.path + '"' : f.path)
      })),
      ...resources
    ]
  }
  async function accept(suggestion: Suggestion) {
    if (!range) return
    const text = suggestion.run()
    const next = insertSuggestion(value, range, text ?? '')
    value = next.value
    ticket++
    range = undefined
    suggestions = []
    save()
    await tick()
    input?.focus()
    input?.setSelectionRange(next.cursor, next.cursor)
  }

  async function submit(steer = false) {
    if (!ready || busy) return
    busy = true
    clearTimeout(saveTimer)
    unsaved = null
    const text = value.trim()
    const cards = snippets
    const prompt = compose(text, cards)
    const files = attachments
    ticket++
    suggestions = []
    value = ''
    thread.draft = ''
    attachments = []
    snippets = []
    range = undefined
    if (
      !(await chat.send(
        prompt || 'Look at the attached image.',
        files.map((f) => f.id),
        steer
      ))
    ) {
      value = text
      snippets = cards
      attachments = files
      save()
    }
    busy = false
  }
  async function stop() {
    if (running) await chat.act('stop', { turn: running.id })
  }

  async function attach(files: Iterable<globalThis.File>) {
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        app.toast(file.name + ' is not an image. Mention project files with @.', 'error')
        continue
      }
      const url = await new Promise<string>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.readAsDataURL(file)
      })
      const list = await chat.act(
        'attachments',
        { op: 'paste', type: file.type, data: url.split(',')[1] },
        threadId
      )
      if (list)
        attachments = list.map((a: Attachment) => ({
          ...a,
          preview: a.preview ?? attachments.find((x) => x.id === a.id)?.preview ?? url
        }))
    }
  }
  async function detach(id: string) {
    const list = await chat.act('attachments', { op: 'remove', key: id }, threadId)
    if (list) attachments = attachments.filter((a) => a.id !== id)
  }

  $effect(() => {
    if (app.picker !== 'model' || !chat.active) return
    picker?.show()
    app.picker = ''
  })
  /** Menus opened by a key hand the focus back to the text. */
  const refocus = (event: Event) => {
    event.preventDefault()
    input?.focus()
  }
  const picking = (name: 'effort' | 'access') => ({
    get open() {
      return chat.active && app.picker === name
    },
    set open(value) {
      app.picker = value ? name : ''
    }
  })
  const effortMenu = picking('effort')
  const accessMenu = picking('access')

  function keydown(event: KeyboardEvent) {
    if (suggestions.length && range) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        index = (index + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length
        return
      }
      if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
        event.preventDefault()
        void accept(suggestions[index])
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        range = undefined
        suggestions = []
        return
      }
    }
    if (event.key === 'Tab' && event.shiftKey && !beside && !chat.current?.helper) {
      event.preventDefault()
      const next = modes[(modes.indexOf(mode) + 1) % modes.length]
      void chat.configure({ access: next.id })
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && running) {
      event.preventDefault()
      void submit(true)
    } else if (preferences.sends(event, value.includes('\n'))) {
      event.preventDefault()
      void submit()
    } else if (event.key === 'Escape' && running) {
      event.preventDefault()
      void stop()
    } else if (event.key === 'Backspace' && !value && snippets.length) {
      event.preventDefault()
      snippets = snippets.slice(0, -1)
      save()
    } else if (event.key === 'ArrowUp' && !event.altKey && !value && !snippets.length) {
      const previous = thread.history.findLast((t) => !t.task)?.prompt
      if (previous) {
        event.preventDefault()
        snippets = []
        add(previous)
        save()
      }
    }
  }
</script>

<svelte:window onpagehide={flush} />

<div class="relative">
  {#if suggestions.length && range}
    <div
      transition:rise={{ y: 6, duration: 120 }}
      role="listbox"
      aria-label="Suggestions"
      class="surface-float absolute right-0 bottom-full left-0 z-20 mb-2 max-h-72 overflow-y-auto rounded-xl p-1"
    >
      {#each suggestions as suggestion, i (i)}
        <button
          role="option"
          aria-selected={i === index}
          class={[
            'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm',
            i === index && 'bg-accent'
          ]}
          onpointermove={() => (index = i)}
          onpointerdown={(e) => {
            e.preventDefault()
            void accept(suggestion)
          }}
        >
          <suggestion.icon class="size-4 text-muted-foreground" /><span>{suggestion.label}</span><span
            class="truncate text-xs text-faint">{suggestion.detail}</span
          >
        </button>
      {/each}
    </div>
  {/if}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class={[
      'overflow-hidden rounded-2xl bg-card shadow-[inset_0_0_0_1px_var(--border),inset_0_1px_0_rgb(255_255_255/6%),0_10px_32px_-14px_rgb(0_0_0/65%)] transition-shadow focus-within:shadow-[inset_0_0_0_1px_rgb(255_255_255/18%),inset_0_1px_0_rgb(255_255_255/8%),0_12px_36px_-14px_rgb(0_0_0/75%)]',
      dropping && 'shadow-[inset_0_0_0_2px_var(--ring)]!'
    ]}
    ondragover={(e) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      dropping = true
    }}
    ondragleave={() => (dropping = false)}
    ondrop={(e) => {
      e.preventDefault()
      dropping = false
      void attach(e.dataTransfer?.files ?? [])
    }}
  >
    {#if request}
      <div transition:slide class="border-b">
        {#key request.id}<RequestCard {request} count={thread.requests.length} />{/key}
      </div>
    {:else if plan && running}
      <div transition:slide><PlanCard {plan} /></div>
    {/if}
    {#each thread.queue as item (item.id)}
      <div
        animate:flip
        transition:slide
        class="flex h-9 items-center gap-2 border-b pr-1.5 pl-4 text-sm"
      >
        <span class="text-xs text-faint">Next</span><span
          class="min-w-0 grow truncate text-secondary-foreground">{summary(item.prompt)}</span
        >
        {#if !running}
          <Button
            variant="ghost"
            size="xs"
            onclick={async () => {
              await chat.act('sendQueued', { item: item.id }, threadId)
            }}>Send</Button
          >
        {/if}
        <Button
          variant="ghost"
          size="xs"
          onclick={async () => {
            const text = await chat.act('unqueue', { item: item.id }, threadId)
            if (typeof text === 'string') add(text)
            if (item.attachments?.length)
              attachments = (await chat.act('attachments', { op: 'list' }, threadId)) ?? attachments
            save()
            input?.focus()
          }}>Edit</Button
        >
      </div>
    {/each}
    {#if snippets.length}
      <div transition:slide class="flex max-h-36 flex-wrap gap-2 overflow-y-auto px-3 pt-3">
        {#each snippets as snippet (snippet.id)}
          <div animate:flip transition:pop>
            <SnippetCard
              {snippet}
              remove={() => {
                snippets = snippets.filter((s) => s.id !== snippet.id)
                save()
                input?.focus()
              }}
            />
          </div>
        {/each}
      </div>
    {/if}
    {#if attachments.length}
      <div transition:slide class="flex flex-wrap gap-2 px-3 pt-3">
        {#each attachments as file (file.id)}
          <div
            animate:flip
            transition:pop
            class="group/file relative size-14 overflow-hidden rounded-lg border bg-well"
            title={file.name}
          >
            {#if file.preview}<img
                src={file.preview}
                alt={file.name}
                class="size-full object-cover"
              />{:else}<Image class="m-auto mt-4 size-5 text-faint" />{/if}
            <button
              aria-label="Remove {file.name}"
              class="absolute top-0.5 right-0.5 grid size-5 place-items-center rounded-md bg-black/70 text-white opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
              onclick={() => detach(file.id)}><X class="size-3" /></button
            >
          </div>
        {/each}
      </div>
    {/if}
    <textarea
      bind:this={input}
      bind:value
      data-composer
      {@attach (node) => {
        chat.input = node
        return () => {
          if (chat.input === node) chat.input = undefined
        }
      }}
      rows="1"
      aria-label="Message"
      spellcheck="false"
      placeholder={request
        ? 'Or tell it what to do instead'
        : running
          ? 'Add a follow-up'
          : beside
            ? server
              ? 'Ask about this server'
              : 'Ask your tutor'
            : 'Ask anything, @ to mention, / for commands'}
      class="block max-h-[min(20rem,calc(var(--pane,100dvh)*0.35))] min-h-[52px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1.5 text-(length:--chat-size) leading-[1.5] outline-none placeholder:text-faint"
      oninput={() => {
        save()
        void suggest()
      }}
      onclick={suggest}
      onblur={() => setTimeout(() => (suggestions = []), 120)}
      onkeydown={keydown}
      onpaste={(e) => {
        const images = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
        if (!images.length) return
        e.preventDefault()
        void attach(images)
      }}
    ></textarea>
    <div class="@container flex h-11 items-center gap-0.5 pr-2 pb-1 pl-2">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              class="rounded-full"
              aria-label="Add to message"><Plus /></Button
            >{/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" side="top">
          <DropdownMenu.Item
            onSelect={async () => {
              const list = await chat.act('attachments', { op: 'add' }, threadId)
              if (list) attachments = list
            }}><Image />Add an image</DropdownMenu.Item
          >
          <DropdownMenu.Item
            onSelect={() =>
              setTimeout(() => {
                value += (value && !/\s$/.test(value) ? ' ' : '') + '@'
                void tick().then(() => {
                  input?.focus()
                  input?.setSelectionRange(value.length, value.length)
                  void suggest()
                })
              }, 60)}><At />Mention a file or resource</DropdownMenu.Item
          >
          <DropdownMenu.Item
            onSelect={() =>
              setTimeout(() => {
                value = '/'
                void tick().then(() => {
                  input?.focus()
                  void suggest()
                })
              }, 60)}><Slash />Commands</DropdownMenu.Item
          >
          {#if !beside}<DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => (app.panelTab = 'resources')}
              ><Network />Give access to a resource</DropdownMenu.Item
            >
            <DropdownMenu.Item onSelect={() => (app.settingsPage = 'data')}
              ><Clock />Schedule a task</DropdownMenu.Item
            >{/if}
        </DropdownMenu.Content>
      </DropdownMenu.Root>

      <ModelPicker bind:this={picker} />
      {#if efforts.length}
        <DropdownMenu.Root bind:open={effortMenu.open}>
          <DropdownMenu.Trigger
            class="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring @max-[360px]:px-1.5"
            aria-label="Reasoning effort"
            title="Reasoning effort ({preferences.keys('effort')})"
          >
            <span class="capitalize">{settings.effort || model?.effort || 'Effort'}</span>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start" side="top" onCloseAutoFocus={refocus}>
            <DropdownMenu.Label>Reasoning effort</DropdownMenu.Label>
            <DropdownMenu.RadioGroup
              value={settings.effort || model?.effort}
              onValueChange={(effort) => chat.configure({ effort })}
            >
              {#each efforts as effort}<DropdownMenu.RadioItem value={effort}
                  ><span class="capitalize">{effort}</span></DropdownMenu.RadioItem
                >{/each}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      {/if}
      {#if !beside && !chat.current?.helper}<DropdownMenu.Root bind:open={accessMenu.open}>
          <DropdownMenu.Trigger
            class={[
              'flex h-7 items-center gap-1.5 rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
              settings.access === 'full'
                ? 'text-waiting'
                : 'text-muted-foreground hover:text-foreground'
            ]}
            aria-label="Access: {mode.label}"
            title="Access ({preferences.keys('access')})"
          >
            <mode.icon class="size-4" /><span class="@max-[440px]:sr-only">{mode.label}</span>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start" side="top" class="w-72" onCloseAutoFocus={refocus}>
            <DropdownMenu.RadioGroup
              value={settings.access}
              onValueChange={(access) => chat.configure({ access: access as Access })}
            >
              {#each modes as m (m.id)}
                <DropdownMenu.RadioItem value={m.id} class="items-start py-1.5"
                  ><m.icon class="mt-0.5" /><span
                    ><span class="block text-foreground">{m.label}</span><span
                      class="text-xs text-muted-foreground">{m.detail}</span
                    ></span
                  ></DropdownMenu.RadioItem
                >
              {/each}
            </DropdownMenu.RadioGroup>
            <p class="border-t px-2 pt-1.5 pb-1 text-xs text-faint">Shift Tab switches between them</p>
          </DropdownMenu.Content>
        </DropdownMenu.Root>{/if}
      {#if canLearn}
        <Tip
          text={thread.learn
            ? 'Learn mode is on: you decide, with a tutor and a quiz before you commit'
            : 'Learn mode: decide yourself, with a tutor and a quiz before you commit'}
          side="top"
        >
          {#snippet children({ props })}<button
              {...props}
              class={[
                'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                thread.learn ? 'text-foreground' : 'text-faint hover:text-foreground'
              ]}
              aria-label="Learn mode"
              aria-pressed={!!thread.learn}
              onclick={toggleLearn}
              ><Learn class="size-4" />{#if thread.learn}<span class="@max-[520px]:hidden">Learn</span
                >{/if}</button
            >{/snippet}
        </Tip>
      {/if}

      <div class="ml-auto flex shrink-0 items-center gap-1.5">
        {#if context !== null}
          <Tip
            text="{context}% of context used ({compact(thread.context!.used)} of {compact(
              thread.context!.size
            )})"
            side="top"
          >
            {#snippet children({ props })}
              <span
                {...props}
                class="grid size-7 place-items-center"
                aria-label="{context}% of context used"
              >
                <svg viewBox="0 0 20 20" class="size-4 -rotate-90"
                  ><circle
                    cx="10"
                    cy="10"
                    r="8"
                    fill="none"
                    stroke="var(--input)"
                    stroke-width="2.5"
                  /><circle
                    cx="10"
                    cy="10"
                    r="8"
                    fill="none"
                    stroke={context > 85 ? 'var(--waiting)' : 'var(--muted-foreground)'}
                    stroke-width="2.5"
                    pathLength="100"
                    stroke-dasharray="{context} 100"
                    class="transition-[stroke-dasharray,stroke] duration-500"
                  /></svg
                >
              </span>
            {/snippet}
          </Tip>
        {/if}
        {#if running && !ready}
          <Tip text="Stop" keys="Esc" side="top">
            {#snippet children({ props })}<Button
                {...props}
                size="icon"
                class="rounded-full"
                aria-label="Stop"
                onclick={stop}><Square class="size-3 fill-current" /></Button
              >{/snippet}
          </Tip>
        {:else}
          {#if running}<Button
              variant="ghost"
              size="icon-sm"
              aria-label="Stop"
              title="Stop (Esc)"
              onclick={stop}><Square class="size-3 fill-current" /></Button
            ><Button
              variant="ghost"
              size="sm"
              class="@max-[440px]:hidden"
              title="Send into the running reply (Ctrl Enter)"
              onclick={() => submit(true)}>Send now</Button
            >{/if}
          <Tip text={running ? 'Queue for next' : 'Send'} keys="Enter" side="top">
            {#snippet children({ props })}<Button
                {...props}
                size="icon"
                class="rounded-full disabled:bg-accent disabled:text-faint disabled:opacity-100"
                aria-label={running ? 'Queue message' : 'Send message'}
                disabled={!ready || busy}
                onclick={() => submit()}><Up /></Button
              >{/snippet}
          </Tip>
        {/if}
      </div>
    </div>
  </div>

  <div class="@container flex h-9 min-w-0 items-center gap-0.5 px-2 text-xs text-muted-foreground">
    {#if below}{@render below()}{:else}{#if server}
        <span class="flex min-w-0 items-center gap-1.5 px-1.5"
          ><Server class="size-3.5 shrink-0" /><span class="truncate">{server.name}</span></span
        >
      {:else if thread.history.length}
        <span class="flex min-w-0 items-center gap-1.5 px-1.5" title={thread.folder}
          ><ProjectMark folder={thread.folder} size={14} /><span class="truncate"
            >{thread.folder ? app.projectName(thread.folder) : 'Scratch'}</span
          ></span
        >
      {:else}
        <ProjectPicker />
      {/if}
      {#if branch}
        <button
          class="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 hover:bg-accent hover:text-foreground"
          onclick={() => app.togglePanel('changes')}
          ><Branch class="size-3.5 shrink-0" /><span class="truncate font-mono text-2xs">{branch}</span
          ></button
        >
      {/if}
      <span class="ml-auto"></span>
      <ResourceMenu />{/if}
  </div>
</div>
