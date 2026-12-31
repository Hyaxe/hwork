<script lang="ts">
  import { tick, untrack } from 'svelte'
  import More from '@lucide/svelte/icons/ellipsis'
  import Right from '@lucide/svelte/icons/panel-right'
  import Down from '@lucide/svelte/icons/arrow-down'
  import Diff from '@lucide/svelte/icons/file-diff'
  import Terminal from '@lucide/svelte/icons/terminal'
  import Pin from '@lucide/svelte/icons/pin'
  import Check from '@lucide/svelte/icons/check'
  import Refresh from '@lucide/svelte/icons/rotate-ccw'
  import Archive from '@lucide/svelte/icons/archive'
  import { Button, DropdownMenu, Kbd, Skeleton, Tip } from '$lib/ui'
  import { call } from '$lib/api'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { app } from '$lib/app/app.svelte'

  import { fade, pop } from '$lib/ui/motion'
  import Sky from '$lib/app/Sky.svelte'
  import ProjectMark from '$lib/app/ProjectMark.svelte'
  import TurnView from './TurnView.svelte'
  import Composer from './Composer.svelte'
  import SidePanel from './SidePanel.svelte'
  import Subagents from './Subagents.svelte'

  let scroller = $state<HTMLElement>()
  let stuck = $state(true)
  let dock = $state(0)
  let git = $state<{ branch: string; added: number; removed: number; count: number }>()

  const thread = $derived(app.thread)
  const turns = $derived(thread?.history.filter((t) => !t.task) ?? [])
  const empty = $derived(!!thread && !turns.length)
  const pulse = $derived(
    turns.length +
      ':' +
      (turns.at(-1)?.items.length ?? 0) +
      ':' +
      JSON.stringify(turns.at(-1)?.items.at(-1) ?? '').length
  )

  $effect(() => {
    void [pulse, dock]
    if (stuck && scroller) scroller.scrollTop = scroller.scrollHeight
  })
  $effect(() => {
    void app.selected
    stuck = true
  })
  $effect(() => {
    if (!app.latest) return
    stuck = true
    untrack(() => scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' }))
  })
  $effect(() => {
    const folder = thread?.folder
    void [app.running?.id, app.panelTab]
    if (!folder) {
      git = undefined
      return
    }
    let stale = false
    call('git', 'status', { folder }).then(
      (status) => {
        if (stale) return
        const sum = (...keys: string[]) =>
          status.changes.reduce((n: number, c: any) => n + keys.reduce((m, k) => m + (c[k] || 0), 0), 0)
        git =
          status.repository === false
            ? undefined
            : {
                branch: status.branch,
                count: status.changes.length,
                added: sum('added', 'stagedAdded'),
                removed: sum('removed', 'stagedRemoved')
              }
      },
      () => !stale && (git = undefined)
    )
    return () => {
      stale = true
    }
  })
  async function older() {
    const height = scroller!.scrollHeight
    await app.reload({ anchor: thread!.history[0].id, direction: 'older' })
    await tick()
    scroller!.scrollTop += scroller!.scrollHeight - height
  }
</script>

<section class="relative flex min-w-0 grow flex-col">
  <header class="relative flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
    {#if thread}
      {#if thread.folder}
        <button
          class="-ml-1.5 flex h-7 shrink-0 items-center gap-2 rounded-md px-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          title="Project settings"
          onclick={() => {
            app.editingProject = thread.folder
            app.settingsPage = 'projects'
          }}
          ><ProjectMark folder={thread.folder} /><span class="max-w-40 truncate"
            >{app.projectName(thread.folder)}</span
          ></button
        >
      {:else}
        <ProjectMark folder="" />
        <span class="shrink-0 text-sm text-muted-foreground">Scratch</span>
      {/if}
      <span class="text-faint" aria-hidden="true">/</span>
      {#if app.owner}
        {@const owner = app.owner}
        <Tip text="Back to the chat that started this subagent"
          >{#snippet children({ props })}<button
              {...props}
              class="max-w-56 min-w-0 truncate rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground"
              onclick={() => app.open(owner.id)}>{owner.title}</button
            >{/snippet}</Tip
        >
        <span class="text-faint" aria-hidden="true">/</span>
      {/if}
      <h1 class="min-w-0 truncate text-sm font-medium" title={thread.title}>{thread.title}</h1>
      <div class="ml-auto flex shrink-0 items-center gap-0.5">
        {#if git?.count}
          <span transition:fade>
            <Tip text="Review changes" keys={preferences.keys('changes')}>
              {#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="sm"
                  onclick={() => app.togglePanel('changes')}
                  ><Diff /><span class="tabular"
                    ><span class="text-positive">+{git!.added}</span>
                    <span class="text-destructive">−{git!.removed}</span></span
                  ></Button
                >{/snippet}
            </Tip>
          </span>
        {/if}
        {#if thread.folder && !app.panelTab}
          <Tip text="Terminal" keys={preferences.keys('terminal')}
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Terminal"
                onclick={() => app.togglePanel('terminal')}><Terminal /></Button
              >{/snippet}</Tip
          >
        {/if}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger
            >{#snippet child({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Thread actions"><More /></Button
              >{/snippet}</DropdownMenu.Trigger
          >
          <DropdownMenu.Content align="end">
            {#if !app.owner}<DropdownMenu.Item
                onSelect={() => app.act('pin', { value: !app.current?.pinned })}
                ><Pin />{app.current?.pinned ? 'Unpin' : 'Pin'}<Kbd
                  keys={preferences.keys('pin')}
                /></DropdownMenu.Item
              >
              <DropdownMenu.Item onSelect={() => app.act('settle', { value: !app.current?.settled })}
                ><Check />{app.current?.settled ? 'Reopen' : 'Settle'}<Kbd
                  keys={preferences.keys('settle')}
                /></DropdownMenu.Item
              >{/if}
            <DropdownMenu.Item
              disabled={!!app.running}
              onSelect={async () => {
                await app.act('forgetSessions')
                app.toast('The next message starts a fresh provider session.')
              }}><Refresh />Start a fresh session</DropdownMenu.Item
            >
            {#if !app.owner}<DropdownMenu.Separator />
              <DropdownMenu.Item
                disabled={!!app.running}
                onSelect={() => app.archive(app.current!)}
                ><Archive />Archive<Kbd keys={preferences.keys('archive')} /></DropdownMenu.Item
              >{/if}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
        {#if !app.panelTab}
          <Tip text="Open panel" keys={preferences.keys(thread.folder ? 'changes' : 'resources')}
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Open panel"
                onclick={() => app.togglePanel(thread.folder ? 'changes' : 'resources')}
                ><Right /></Button
              >{/snippet}</Tip
          >
        {/if}
      </div>
    {/if}
  </header>

  {#if !thread}
    <div class="mx-auto w-full max-w-(--chat-width) space-y-4 px-6 pt-10" aria-busy="true">
      <Skeleton class="ml-auto h-10 w-1/2" /><Skeleton class="h-4 w-5/6" /><Skeleton
        class="h-4 w-2/3"
      />
    </div>
  {:else if empty}
    <Sky />
    <div
      class="arrive relative flex min-h-0 grow flex-col justify-center overflow-y-auto px-6 pb-[12vh]"
    >
      <div class="mx-auto w-full max-w-(--chat-width)">
        <h2
          class="mb-6 text-center text-[28px] leading-tight font-semibold tracking-[-0.022em] text-balance"
        >
          {#if thread.folder}What are we doing in {app.projectName(thread.folder)}?{:else}What are we working
            on?{/if}
        </h2>
        {#key thread.id}<Composer branch={git?.branch} />{/key}
      </div>
    </div>
  {:else}
    <div
      bind:this={scroller}
      class="min-h-0 grow overflow-y-auto [scrollbar-gutter:stable_both-edges]"
      onscroll={(e) => {
        const el = e.currentTarget
        stuck = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      }}
    >
      {#key thread.id}
        <div class="arrive mx-auto w-full max-w-(--chat-width) px-6 pt-6 pb-8">
          {#if thread.older}<div class="mb-6 text-center">
              <Button variant="ghost" size="sm" onclick={older}>Load earlier messages</Button>
            </div>{/if}
          {#each turns as turn, i (turn.id)}<TurnView {turn} last={i === turns.length - 1} />{/each}
        </div>
      {/key}
    </div>
    <div bind:clientHeight={dock} class="relative shrink-0 px-6">
      <div
        class="pointer-events-none absolute inset-x-0 -top-6 h-6 bg-linear-to-t from-background to-transparent"
      ></div>
      {#if !stuck}
        <div transition:pop class="absolute -top-11 left-1/2 z-10 -translate-x-1/2">
          <Button
            variant="secondary"
            size="icon"
            class="surface-float rounded-full"
            aria-label="Jump to latest"
            onclick={() => {
              stuck = true
              scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
            }}><Down /></Button
          >
        </div>
      {/if}
      <div class="mx-auto w-full max-w-(--chat-width)">
        <Subagents />
        {#key thread.id}<Composer branch={git?.branch} />{/key}
      </div>
    </div>
  {/if}
</section>
{#if app.panelTab && thread}<SidePanel />{/if}
