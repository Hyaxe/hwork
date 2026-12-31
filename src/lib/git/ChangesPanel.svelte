<script lang="ts">
  import { onMount } from 'svelte'
  import Down from '@lucide/svelte/icons/arrow-down'
  import Up from '@lucide/svelte/icons/arrow-up'
  import Refresh from '@lucide/svelte/icons/refresh-cw'
  import More from '@lucide/svelte/icons/ellipsis'
  import Plus from '@lucide/svelte/icons/plus'
  import Minus from '@lucide/svelte/icons/minus'
  import Undo from '@lucide/svelte/icons/undo-2'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import Tree from '@lucide/svelte/icons/list-tree'
  import Columns from '@lucide/svelte/icons/columns-2'
  import Collapse from '@lucide/svelte/icons/chevrons-down-up'
  import Expand from '@lucide/svelte/icons/chevrons-up-down'
  import Trees from '@lucide/svelte/icons/folder-git-2'
  import Link from '@lucide/svelte/icons/link'
  import Wrap from '@lucide/svelte/icons/wrap-text'
  import Clean from '@lucide/svelte/icons/check-check'
  import Repo from '@lucide/svelte/icons/folder-git'
  import Signature from '@lucide/svelte/icons/signature'
  import Key from '@lucide/svelte/icons/key-round'
  import { Button, Dialog, DropdownMenu, Empty, Field, Input, Spinner, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { call, listen } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { preferences } from '$lib/settings/preferences.svelte'
  import AccountMenu from './AccountMenu.svelte'
  import BranchMenu from './BranchMenu.svelte'
  import ChangeFile from './ChangeFile.svelte'
  import History from './History.svelte'
  import Worktrees from './Worktrees.svelte'
  import QuizDialog from './QuizDialog.svelte'
  import type { Quiz } from '$lib/app/types'
  import type { Hunk } from './diff'
  import { describeAccount, repository, type Entry, type Transfer, type Reviewed } from './state.svelte'
  import { treeRows } from './tree'

  let { folder, thread }: { folder: string; thread: string } = $props()

  const repo = $derived(repository(folder))
  const status = $derived(repo.status)
  const view = $derived(preferences.values)
  let width = $state(440)
  /** Below this, two columns of code are too narrow to read. */
  const splitFits = $derived(width >= 640)
  const split = $derived(splitFits && view.diffMode === 'split')

  let discarding = $state<{ paths: string[]; hunk?: Hunk; expected?: Reviewed[] } | null>(null)
  const askDiscard = (request: { paths: string[]; hunk?: Hunk }) =>
    (discarding = { ...request, expected: repo.reviewed(request.paths) })
  let pushing = $state(false)
  let worktrees = $state(false)
  let addingRemote = $state(false)
  let remoteName = $state('origin')
  let remoteUrl = $state('')
  let remoteError = $state('')
  let message = $state<HTMLTextAreaElement>()

  const sections = $derived(
    [
      { id: 'conflicts', title: 'Conflicts', items: repo.conflicts },
      { id: 'staged', title: 'Staged', items: repo.staged },
      {
        id: 'unstaged',
        title: repo.staged.length || repo.conflicts.length ? 'Not staged' : 'Changes',
        items: repo.unstaged
      }
    ].filter((section) => section.items.length)
  )
  const everything = $derived([...repo.conflicts, ...repo.staged, ...repo.unstaged])
  const anyOpen = $derived(everything.some((e) => repo.open.has(e.key)))
  const commitAll = $derived(!repo.staged.length && repo.unstaged.length > 0)
  const canCommit = $derived(
    !!repo.message.trim() &&
      !repo.busy &&
      !repo.conflicts.length &&
      (repo.staged.length > 0 || commitAll) &&
      !!repo.signer.name
  )
  const files = (count: number) => count + (count === 1 ? ' file' : ' files')

  /** The one transfer that makes sense now. */
  const next = $derived.by((): { kind: Transfer; label: string } | null => {
    if (!status?.repository || !repo.remotes.length || repo.detached) return null
    if (status.behind) return { kind: 'pull', label: 'Pull ' + status.behind }
    if (!repo.started) return null
    if (!status.upstream) return { kind: 'push', label: 'Publish' }
    if (status.ahead) return { kind: 'push', label: 'Push ' + status.ahead }
    return { kind: 'fetch', label: 'Fetch' }
  })
  const blocked = $derived(!!repo.busy || !!repo.detached)

  onMount(() => {
    void repo.refresh()
    void call('files', 'watch', { folder }).catch(() => {})
    const stop = listen((frame) => {
      if (frame.event === 'files' && frame.folder === folder) repo.refreshSoon()
      else if (frame.thread !== thread) return
      else if (
        frame.event === 'item' &&
        ['edit', 'command'].includes(frame.item.kind) &&
        frame.item.status !== 'running'
      )
        repo.refreshSoon()
      else if (frame.event === 'turn' && frame.turn.finished) repo.refreshSoon()
    })
    return () => {
      stop()
      void call('files', 'unwatch', { folder }).catch(() => {})
    }
  })

  $effect(() => {
    void repo.message
    if (!message) return
    message.style.height = 'auto'
    message.style.height = Math.min(message.scrollHeight, 180) + 'px'
  })

  function start(kind: Transfer) {
    if (kind === 'pull' && repo.count)
      return app.toast('Commit or discard your changes before you pull.', 'error')
    if (!repo.endpoint(kind))
      return app.toast('This remote needs one HTTPS or SSH address without a password in it.', 'error')
    if (kind === 'push') pushing = true
    else void repo.transfer(kind)
  }
  function toggleAll() {
    if (anyOpen) return repo.open.clear()
    for (const item of everything.slice(0, 40)) {
      repo.open.add(item.key)
      void repo.loadDiff(item)
    }
  }
  async function discard() {
    const request = discarding!
    discarding = null
    if (request.hunk) await repo.hunk(request.paths[0], request.hunk.patch, 'discard')
    else await repo.discard(request.paths, request.expected)
  }
  async function addRemote(event: SubmitEvent) {
    event.preventDefault()
    remoteError = ''
    try {
      await repo.api('addRemote', { remote: remoteName.trim(), url: remoteUrl.trim() })
      addingRemote = false
      remoteUrl = ''
      await repo.refresh()
    } catch (error) {
      remoteError = (error as Error).message
    }
  }
  const deletes = $derived(
    discarding && !discarding.hunk
      ? repo.unstaged.filter((e) => e.code === '?' && discarding!.paths.includes(e.path)).length
      : 0
  )
  /** Learn mode asks about the change first. The quiz can always be skipped. */
  let quiz = $state<Quiz | null>(null)
  let asking = $state(false)
  async function commit() {
    if (!canCommit || asking || quiz) return
    if (!app.thread?.learn) return void repo.commit(commitAll)
    asking = true
    const next: Quiz | undefined = await app.act('quiz', { op: 'start', all: commitAll }, thread)
    asking = false
    const passed = next?.state === 'graded' && next.questions.every((q) => q.ok)
    // Without a quiz the reason was shown, and the commit goes on.
    if (!next || passed || ['none', 'skipped'].includes(next.state)) void repo.commit(commitAll)
    else quiz = next
  }
  const sectionPaths = (items: Entry[]) => items.map((e) => e.path)
</script>

<svelte:window onfocus={() => repo.refreshSoon(0)} />

{#snippet tool(label: string, Icon: typeof Plus, run: () => void, pressed?: boolean, disabled = false)}
  <Tip text={label}>
    {#snippet children({ props })}<Button
        {...props}
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        aria-pressed={pressed}
        {disabled}
        onclick={run}><Icon /></Button
      >{/snippet}
  </Tip>
{/snippet}

{#snippet sectionTools(items: Entry[], staged: boolean, conflicts: boolean)}
  {#if staged}{@render tool(
      'Unstage all',
      Minus,
      () => repo.unstage(sectionPaths(items)),
      undefined,
      !!repo.busy
    )}
  {:else if !conflicts}
    {@render tool(
      'Discard all',
      Undo,
      () => askDiscard({ paths: sectionPaths(items) }),
      undefined,
      !!repo.busy
    )}
    {@render tool('Stage all', Plus, () => repo.stage(sectionPaths(items)), undefined, !!repo.busy)}
  {/if}
{/snippet}

<section class="flex min-h-0 min-w-0 grow flex-col" aria-label="Changes" bind:clientWidth={width}>
  {#if !status}
    {#if repo.error}
      <Empty icon={Repo} title="Git is not available here" text={repo.error}
        ><Button size="sm" variant="secondary" onclick={repo.refresh}>Try again</Button></Empty
      >
    {:else}<div in:fade class="m-auto"><Spinner class="size-5" /></div>{/if}
  {:else if !status.repository}
    <Empty
      icon={Repo}
      title="Not a Git repository yet"
      text="Create one to review changes, commit them and go back when something breaks."
    >
      <Button
        size="sm"
        disabled={!!repo.busy}
        onclick={() => repo.run('Creating', () => repo.api('init', { confirm: true }))}
        >Create repository</Button
      >
    </Empty>
  {:else}
    <header in:fade class="flex h-10 shrink-0 items-center gap-1 pr-1.5 pl-1.5">
      <BranchMenu {repo} />
      {#if status.upstream && (status.ahead || status.behind)}
        <span
          transition:fade
          class="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular"
          title="Compared with {status.upstream}"
        >
          {#if status.ahead}<span transition:fade class="flex items-center"
              ><Up class="size-3" />{status.ahead}<span class="sr-only">to push</span></span
            >{/if}
          {#if status.behind}<span transition:fade class="flex items-center"
              ><Down class="size-3" />{status.behind}<span class="sr-only">to pull</span></span
            >{/if}
        </span>
      {/if}
      <div class="ml-auto flex shrink-0 items-center gap-0.5">
        {#if repo.busy}
          <span
            in:fade
            role="status"
            class="flex items-center gap-1.5 px-2 text-xs text-muted-foreground"
            ><Spinner class="size-3.5" />{repo.busy}</span
          >
        {:else if next}
          <Button
            variant={next.kind === 'fetch' ? 'ghost' : 'secondary'}
            size="sm"
            disabled={blocked}
            onclick={() => start(next.kind)}
            >{#if next.kind === 'push'}<Up />{:else if next.kind === 'pull'}<Down />{:else}<Refresh
                class="size-3.5"
              />{/if}{next.label}</Button
          >
        {:else if !repo.remotes.length}
          <Button variant="ghost" size="sm" onclick={() => (addingRemote = true)}
            ><Link class="size-3.5" />Add remote</Button
          >
        {/if}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="More Git actions"><More /></Button
              >{/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" class="w-60">
            {#if repo.remotes.length}
              {#if repo.remotes.length > 1}
                <DropdownMenu.Label>Remote</DropdownMenu.Label>
                <DropdownMenu.RadioGroup
                  value={repo.remote?.name}
                  onValueChange={(name) => (repo.remoteName = name)}
                >
                  {#each repo.remotes as remote (remote.name)}<DropdownMenu.RadioItem
                      value={remote.name}>{remote.name}</DropdownMenu.RadioItem
                    >{/each}
                </DropdownMenu.RadioGroup>
                <DropdownMenu.Separator />
              {/if}
              <DropdownMenu.Item disabled={blocked} onSelect={() => start('fetch')}
                ><Refresh />Fetch</DropdownMenu.Item
              >
              <DropdownMenu.Item disabled={blocked} onSelect={() => start('pull')}
                ><Down />Pull</DropdownMenu.Item
              >
              <DropdownMenu.Item disabled={blocked || !repo.started} onSelect={() => start('push')}
                ><Up />Push</DropdownMenu.Item
              >
              <DropdownMenu.Separator />
            {/if}
            <DropdownMenu.Item onSelect={() => (addingRemote = true)}
              ><Link />Add remote</DropdownMenu.Item
            >
            <DropdownMenu.Item disabled={!repo.started} onSelect={() => (worktrees = true)}
              ><Trees />Worktrees</DropdownMenu.Item
            >
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => preferences.set({ diffWrap: !view.diffWrap })}
              ><Wrap />{view.diffWrap ? 'Scroll long lines' : 'Wrap long lines'}</DropdownMenu.Item
            >
            <DropdownMenu.Item onSelect={() => void repo.refresh()}
              ><Refresh />Refresh</DropdownMenu.Item
            >
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>
    </header>

    <div in:fade class="flex h-9 shrink-0 items-center gap-0.5 border-b px-1.5 pb-1">
      {#each [{ id: 'changes' as const, label: 'Changes' }, { id: 'history' as const, label: 'History' }] as tab (tab.id)}
        <button
          class={[
            'flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
            repo.tab === tab.id ? 'text-foreground' : 'text-faint hover:text-foreground'
          ]}
          aria-pressed={repo.tab === tab.id}
          onclick={() => {
            repo.tab = tab.id
            if (tab.id === 'history') void repo.loadHistory().catch(app.error)
          }}
          >{tab.label}{#if tab.id === 'changes' && repo.count}<span
              transition:fade
              class="tabular text-muted-foreground">{repo.count}</span
            >{/if}</button
        >
      {/each}
      <div class="ml-auto flex">
        {#if repo.tab === 'changes' && repo.count}
          {@render tool(
            anyOpen ? 'Collapse all' : 'Expand all',
            anyOpen ? Collapse : Expand,
            toggleAll
          )}
          {@render tool(
            'Group by folder',
            Tree,
            () => preferences.set({ changesTree: !view.changesTree }),
            view.changesTree
          )}
        {/if}
        {@render tool(
          splitFits ? 'Side by side' : 'Side by side needs a wider panel',
          Columns,
          () => preferences.set({ diffMode: view.diffMode === 'split' ? 'unified' : 'split' }),
          split,
          !splitFits
        )}
      </div>
    </div>

    {#if repo.error}<p transition:fade role="alert" class="border-b px-4 py-2 text-sm text-destructive">
        {repo.error}
      </p>{/if}

    {#if repo.tab === 'history'}
      <History {repo} {split} />
    {:else if !repo.count}
      <Empty
        icon={Clean}
        title="No changes"
        text={repo.started
          ? 'Everything on ' + status.branch + ' is committed.'
          : 'Add a file to make the first commit.'}
      >
        {#if next?.kind === 'push'}<Button size="sm" onclick={() => start('push')}
            ><Up />{next.label}</Button
          >{/if}
      </Empty>
    {:else}
      <div in:fade class="min-h-0 grow overflow-y-auto overscroll-contain pb-3">
        {#each sections as section (section.id)}
          {@const staged = section.id === 'staged'}
          <div class="sticky top-0 z-[3] flex h-8 items-center gap-2 bg-background pr-1.5 pl-4">
            <h3 class="text-xs font-medium text-muted-foreground">{section.title}</h3>
            <span class="text-xs text-faint tabular">{section.items.length}</span>
            <div class="ml-auto flex">
              {@render sectionTools(section.items, staged, section.id === 'conflicts')}
            </div>
          </div>
          <ul>
            {#if view.changesTree}
              {#each treeRows( section.items, (path) => repo.closedFolders.has(section.id + path) ) as row (row.key)}
                {#if row.type === 'folder'}
                  <li
                    transition:slide
                    class="group/dir flex h-[30px] items-center pr-1.5 hover:bg-muted"
                  >
                    <button
                      class="flex h-full min-w-0 grow items-center gap-1.5 text-left text-muted-foreground"
                      style:padding-left="{10 + row.depth * 14}px"
                      aria-expanded={!row.closed}
                      onclick={() =>
                        row.closed
                          ? repo.closedFolders.delete(section.id + row.path)
                          : repo.closedFolders.add(section.id + row.path)}
                      ><Chevron
                        class={[
                          'size-3.5 text-faint transition-transform duration-120',
                          !row.closed && 'rotate-90'
                        ]}
                      /><span class="truncate">{row.label}</span></button
                    >
                    {#if section.id !== 'conflicts'}
                      <span
                        transition:fade
                        class="hidden group-focus-within/dir:flex group-hover/dir:flex"
                        >{@render tool(
                          staged ? 'Unstage folder' : 'Stage folder',
                          staged ? Minus : Plus,
                          () => (staged ? repo.unstage(row.paths) : repo.stage(row.paths)),
                          undefined,
                          !!repo.busy
                        )}</span
                      >
                    {/if}
                  </li>
                {:else}
                  <ChangeFile
                    item={row.item}
                    {repo}
                    {split}
                    depth={row.depth}
                    bare
                    discard={askDiscard}
                  />
                {/if}
              {/each}
            {:else}
              {#each section.items as item (item.key)}
                <ChangeFile {item} {repo} {split} discard={askDiscard} />
              {/each}
            {/if}
          </ul>
        {/each}
      </div>
    {/if}

    {#if repo.count && repo.tab === 'changes'}
      <form
        transition:fade
        class="shrink-0 border-t p-2.5"
        onsubmit={(event) => {
          event.preventDefault()
          void commit()
        }}
      >
        <textarea
          bind:this={message}
          bind:value={repo.message}
          rows="2"
          aria-label="Commit message"
          placeholder={repo.conflicts.length ? 'Resolve the conflicts to commit' : 'Commit message'}
          class="block max-h-[180px] w-full resize-none rounded-md bg-muted px-2.5 py-2 text-sm shadow-[inset_0_0_0_1px_var(--input)] outline-none placeholder:text-faint focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
          onkeydown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && canCommit) {
              event.preventDefault()
              void commit()
            }
          }}
        ></textarea>
        <div class="mt-2 flex items-center gap-2">
          <AccountMenu {repo}>
            {#snippet trigger({ props })}
              <button
                {...props}
                type="button"
                title="Commit as {repo.signer.name} <{repo.signer
                  .email}>. Push and pull as {describeAccount(repo.account)}."
                class={[
                  'flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-xs transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent',
                  repo.signer.name ? 'text-muted-foreground' : 'text-waiting'
                ]}
                ><Signature class="size-3.5" /><span class="truncate"
                  >{repo.signer.name || 'Choose a name'}</span
                >{#if repo.account}<Key class="ml-1 size-3.5" /><span transition:fade class="truncate"
                    >{repo.account.login ?? repo.account.label}</span
                  >{/if}</button
              >
            {/snippet}
          </AccountMenu>
          <Button type="submit" size="sm" class="ml-auto" disabled={!canCommit || asking}
            >{commitAll
              ? 'Commit all ' + files(repo.unstaged.length)
              : repo.staged.length
                ? 'Commit ' + files(repo.staged.length)
                : 'Commit'}</Button
          >
        </div>
      </form>
    {/if}
  {/if}
</section>

{#if quiz}
  <QuizDialog
    bind:quiz
    close={() => (quiz = null)}
    commit={() => {
      quiz = null
      void repo.commit(commitAll)
    }}
  />
{/if}

{#if discarding}
  {@const count = discarding.paths.length}
  <Dialog
    title={discarding.hunk
      ? 'Discard this change?'
      : deletes === count
        ? 'Delete ' + files(count) + '?'
        : 'Discard changes to ' + files(count) + '?'}
    description={deletes && deletes < count
      ? files(deletes) + ' not in Git yet will be deleted. This cannot be undone.'
      : 'This cannot be undone.'}
    close={() => (discarding = null)}
    class="w-[min(420px,calc(100vw-32px))]"
  >
    <ul class="max-h-40 overflow-y-auto font-mono text-xs leading-5 text-secondary-foreground">
      {#each discarding.paths.slice(0, 50) as path (path)}<li
          animate:flip
          transition:slide
          class="truncate"
          title={path}
        >
          {path}
        </li>{/each}
      {#if count > 50}<li transition:fade class="text-faint">and {count - 50} more</li>{/if}
    </ul>
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (discarding = null)}>Cancel</Button>
      <Button variant="destructive" onclick={discard}
        >{deletes === count && !discarding?.hunk ? 'Delete' : 'Discard'}</Button
      >
    {/snippet}
  </Dialog>
{/if}

{#if pushing && status}
  <Dialog
    title={status.upstream ? 'Push to ' + repo.remote?.name + '?' : 'Publish ' + status.branch + '?'}
    close={() => (pushing = false)}
    class="w-[min(420px,calc(100vw-32px))]"
  >
    <dl class="grid grid-cols-[88px_minmax(0,1fr)] gap-y-2 text-sm">
      <dt class="text-muted-foreground">To</dt>
      <dd class="font-mono text-xs leading-[18px] [overflow-wrap:anywhere]">
        {repo.endpoint('push')?.destination}
      </dd>
      <dt class="text-muted-foreground">Branch</dt>
      <dd>
        {status.branch}{#if status.ahead}<span transition:fade class="text-muted-foreground"
            >, {status.ahead} {status.ahead === 1 ? 'commit' : 'commits'}</span
          >{/if}
      </dd>
      <dt class="text-muted-foreground">Signed in as</dt>
      <dd>{describeAccount(repo.account)}</dd>
    </dl>
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (pushing = false)}>Cancel</Button>
      <Button
        onclick={() => {
          pushing = false
          void repo.transfer('push')
        }}>{status.upstream ? 'Push' : 'Publish'}</Button
      >
    {/snippet}
  </Dialog>
{/if}

{#if addingRemote}
  <Dialog
    title="Add remote"
    description="Where this repository is pushed to and pulled from."
    close={() => (addingRemote = false)}
  >
    <form id="git-remote" class="flex flex-col gap-4" onsubmit={addRemote}>
      <Field label="Address" error={remoteError}
        >{#snippet children(id)}<Input
            {id}
            bind:value={remoteUrl}
            class="font-mono"
            autocomplete="off"
            placeholder="https://github.com/ada/engine.git"
          />{/snippet}</Field
      >
      <Field label="Name"
        >{#snippet children(id)}<Input
            {id}
            bind:value={remoteName}
            class="font-mono"
            autocomplete="off"
          />{/snippet}</Field
      >
    </form>
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (addingRemote = false)}>Cancel</Button>
      <Button type="submit" form="git-remote" disabled={!remoteUrl.trim() || !remoteName.trim()}
        >Add remote</Button
      >
    {/snippet}
  </Dialog>
{/if}

{#if worktrees}<Worktrees {repo} close={() => (worktrees = false)} />{/if}
