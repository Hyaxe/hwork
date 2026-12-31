<script lang="ts">
  import { onMount, tick, untrack } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Plus from '@lucide/svelte/icons/plus'
  import Shell from '@lucide/svelte/icons/square-terminal'
  import X from '@lucide/svelte/icons/x'
  import { call, connection, listen } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { Button, DropdownMenu, Empty, Spinner } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import AskDialog from './AskDialog.svelte'
  import { Asker } from './asker.svelte'
  import { TerminalCore } from './core.svelte'
  import TerminalView from './TerminalView.svelte'

  let { folder }: { folder: string } = $props()
  type Session = { id: string; shell: string; title: string; exited: boolean; exitCode: number | null }
  type Snapshot = Session & { output: string; cursor: number }
  type Frame = {
    event: string
    id?: string
    data?: string
    cursor?: number
    title?: string
    exited?: boolean
    exitCode?: number
    closed?: boolean
  }

  const shellKey = 'hwork.terminal.shell'
  const asker = new Asker()
  const cores = new SvelteMap<string, TerminalCore>()
  /** How much of each terminal is on screen, as an offset into everything it printed. */
  const cursors = new Map<string, number>()
  /** Frames that arrive while a terminal is still attaching. */
  const waiting = new Map<string, Frame[]>()

  let shells = $state<{ id: string; label: string }[]>([])
  let sessions = $state<Session[]>([])
  let active = $state('')
  let loading = $state(true)
  let busy = $state(false)
  let error = $state('')
  let epoch = 0

  const name = $derived(folder.split(/[/\\]/).filter(Boolean).at(-1) ?? folder)
  const core = $derived(cores.get(active))
  const current = $derived(sessions.find((session) => session.id === active))
  const labels = $derived.by(() => {
    const seen: Record<string, number> = {}
    return new Map(
      sessions.map((session) => {
        seen[session.shell] = (seen[session.shell] ?? 0) + 1
        const label = shells.find((shell) => shell.id === session.shell)?.label ?? session.shell
        return [session.id, label + (seen[session.shell] > 1 ? ' ' + seen[session.shell] : '')]
      })
    )
  })

  function preferred() {
    let saved: string | null = null
    try {
      saved = localStorage.getItem(shellKey)
    } catch {
      saved = null
    }
    return shells.find((shell) => shell.id === saved) ?? shells[0]
  }
  function add(session: Session) {
    const { id } = session
    if (!sessions.some((s) => s.id === id)) sessions.push(session)
    cores.set(
      id,
      new TerminalCore({
        send: (text) => call('terminal', 'input', { id, text }),
        resize: (cols, rows) => call('terminal', 'resize', { id, cols, rows }),
        ask: asker.ask,
        restart: () => void restart(id),
        fail: (reason) => app.error(reason)
      })
    )
  }
  async function attach(id: string) {
    const target = cores.get(id)
    if (!target) return
    cursors.delete(id)
    const early: Frame[] = []
    waiting.set(id, early)
    let shot: Snapshot
    try {
      shot = await call<Snapshot>('terminal', 'attach', { id })
    } finally {
      if (waiting.get(id) === early) waiting.delete(id)
    }
    if (cores.get(id) !== target) return
    cursors.set(id, shot.cursor)
    target.live = !shot.exited
    void target.replay(shot.output, true)
    if (shot.exited) exited(id, shot.exitCode)
    else target.sync()
    for (const frame of early) receive(frame)
  }
  function exited(id: string, code: number | null) {
    const session = sessions.find((s) => s.id === id)
    if (session) Object.assign(session, { exited: true, exitCode: code })
    cores.get(id)?.end()
  }
  function receive(frame: Frame) {
    if (frame.event !== 'term' || !frame.id) return
    if (frame.closed) return drop(frame.id)
    const session = sessions.find((s) => s.id === frame.id)
    waiting.get(frame.id)?.push(frame)
    const at = cursors.get(frame.id)
    if (!session || at === undefined) return
    if (frame.title !== undefined) session.title = frame.title
    if (frame.data && frame.cursor !== undefined) {
      const start = frame.cursor - frame.data.length
      if (start > at) return void attach(frame.id).catch((reason) => app.error(reason))
      if (frame.cursor > at) {
        cores.get(frame.id)?.write(frame.data.slice(at - start))
        cursors.set(frame.id, frame.cursor)
      }
    }
    if (frame.exited) exited(frame.id, frame.exitCode ?? null)
  }
  function forget(id: string) {
    cores.get(id)?.dispose()
    cores.delete(id)
    cursors.delete(id)
  }
  function reset() {
    epoch++
    for (const id of [...cores.keys()]) forget(id)
    sessions = []
  }

  async function load() {
    const ticket = ++epoch
    error = ''
    loading = !sessions.length
    try {
      const [installed, rows] = await Promise.all([
        shells.length ? shells : call('terminal', 'shells'),
        call<Session[]>('terminal', 'list', { folder })
      ])
      if (ticket !== epoch) return
      shells = installed
      for (const id of [...cores.keys()]) if (!rows.some((row) => row.id === id)) forget(id)
      sessions = rows
      for (const row of rows) if (!cores.has(row.id)) add(row)
      if (!rows.some((row) => row.id === active)) active = rows.at(-1)?.id ?? ''
      await Promise.all(rows.map((row) => attach(row.id)))
    } catch (reason) {
      if (ticket === epoch) error = (reason as Error).message
    } finally {
      if (ticket === epoch) loading = false
    }
  }
  async function open(shell = preferred()?.id, replacing = '') {
    if (busy || !shell) return
    busy = true
    error = ''
    const ticket = epoch
    try {
      if (!replacing) localStorage.setItem(shellKey, shell)
    } catch {
      // Remembering the shell is a convenience.
    }
    try {
      const { cols, rows } = core ?? { cols: 80, rows: 30 }
      const { id } = await call('terminal', 'open', { folder, shell, cols, rows })
      if (ticket !== epoch) return
      const place = sessions.findIndex((s) => s.id === replacing)
      const session = { id, shell, title: '', exited: false, exitCode: null }
      if (place >= 0) {
        sessions[place] = session
        forget(replacing)
        void call('terminal', 'close', { id: replacing }).catch(() => {})
      }
      add(session)
      show(id)
      await attach(id)
      if (active === id) cores.get(id)?.focus()
    } catch (reason) {
      if (sessions.length) app.error(reason)
      else error = (reason as Error).message
    } finally {
      busy = false
    }
  }
  function restart(id: string) {
    const session = sessions.find((s) => s.id === id)
    if (session?.exited) return open(session.shell, id)
  }
  function show(id: string) {
    active = id
    void tick().then(() => cores.get(id)?.focus())
  }
  async function close(id: string) {
    if (!sessions.some((s) => s.id === id)) return
    try {
      await call('terminal', 'close', { id })
    } catch (reason) {
      return app.error(reason)
    }
    drop(id, true)
  }
  /** Another window may close a shell too, and then the keyboard stays where it is. */
  function drop(id: string, focus = false) {
    const index = sessions.findIndex((s) => s.id === id)
    if (index < 0) return
    sessions = sessions.filter((s) => s.id !== id)
    forget(id)
    if (active !== id) return
    active = (sessions[index] ?? sessions[index - 1])?.id ?? ''
    if (active && focus) show(active)
  }

  $effect(() => {
    void folder
    untrack(() => {
      const start = app.startTerminal
      app.startTerminal = false
      void load().then(() => {
        if (!start || error) return
        if (sessions.length) show(active)
        else void open()
      })
    })
    return () => untrack(reset)
  })
  onMount(() => {
    const stop = listen(receive)
    let lost = false
    const unwatch = connection.subscribe((state) => {
      if (state === 'lost') lost = true
      if (state !== 'open' || !lost) return
      lost = false
      void load()
    })
    return () => {
      stop()
      unwatch()
    }
  })
</script>

<section class="flex h-full min-h-0 w-full min-w-0 grow flex-col bg-well" aria-label="Project terminal">
  {#if sessions.length}
    <div in:fade class="flex h-9 shrink-0 items-center gap-1 border-b bg-background px-2">
      <div
        class="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
        role="tablist"
        aria-label="Terminals"
      >
        {#each sessions as session (session.id)}
          {@const selected = session.id === active}
          <div
            animate:flip
            transition:slide={{ axis: 'x' }}
            class={[
              'group flex h-7 shrink-0 items-center rounded-md text-xs transition-colors',
              selected
                ? 'bg-selected text-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            ]}
            role="presentation"
            title={session.title || folder}
            onauxclick={(event) => event.button === 1 && void close(session.id)}
          >
            <button
              role="tab"
              aria-selected={selected}
              class="flex h-full items-center gap-1.5 rounded-md pl-2 font-medium"
              onclick={() => show(session.id)}
            >
              <Shell class="size-3.5 {session.exited ? 'text-faint' : 'text-positive'}" />{labels.get(
                session.id
              )}
            </button>
            <button
              class={[
                'mx-1 grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:opacity-100',
                !selected && 'opacity-0 group-hover:opacity-100'
              ]}
              aria-label="Close {labels.get(session.id)}"
              onclick={() => void close(session.id)}><X class="size-3.5" /></button
            >
          </div>
        {/each}
      </div>
      {@render more('icon-xs')}
    </div>
    <div in:fade class="min-h-0 grow">
      {#if core}<TerminalView {core} label={`Terminal output from ${name}`} />{/if}
    </div>
    {#if current?.exited}
      <div
        transition:fade
        class="flex h-11 shrink-0 items-center gap-2 border-t bg-background px-3 text-sm"
        role="status"
      >
        <span class="truncate">Exited with code {current.exitCode ?? 'unknown'}</span>
        <Button class="ml-auto" size="sm" disabled={busy} onclick={() => void restart(current.id)}
          >Start again</Button
        >
        <Button size="sm" variant="ghost" onclick={() => void close(current.id)}>Close</Button>
      </div>
    {/if}
  {:else if loading}
    <div in:fade class="m-auto"><Spinner /></div>
  {:else}
    <Empty
      icon={Shell}
      title="No terminal running"
      text={error || `Commands run in ${name} with your Windows account.`}
    >
      {#if shells.length}
        <div in:fade class="flex gap-1">
          <Button disabled={busy} onclick={() => void open()}
            >{#if busy}<Spinner class="text-current" />{/if}Start {preferred()?.label}</Button
          >
          {#if shells.length > 1}{@render more('icon')}{/if}
        </div>
      {:else}<Button onclick={() => void load()}>Try again</Button>{/if}
    </Empty>
  {/if}
</section>
<AskDialog {asker} />

{#snippet more(size: 'icon' | 'icon-xs')}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button
          {...props}
          variant={size === 'icon' ? 'secondary' : 'ghost'}
          {size}
          disabled={busy}
          aria-label={size === 'icon' ? 'Choose a shell' : 'New terminal'}
          title={size === 'icon' ? 'Choose a shell' : 'New terminal'}
          >{#if size === 'icon'}<Chevron />{:else}<Plus />{/if}</Button
        >
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="start">
      {#each shells as shell (shell.id)}
        <DropdownMenu.Item onSelect={() => void open(shell.id)}
          ><Shell />{shell.label}</DropdownMenu.Item
        >
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}
