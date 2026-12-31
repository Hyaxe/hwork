<script lang="ts">
  import { onMount } from 'svelte'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Lock from '@lucide/svelte/icons/lock'
  import { Button, Dialog, Input, Spinner, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { basename } from '$lib/app/format'
  import type { Repository, Worktree } from './state.svelte'

  let { repo, close }: { repo: Repository; close: () => void } = $props()
  let list = $state<Worktree[]>()
  let branch = $state('')
  let busy = $state('')
  let error = $state('')
  const name = $derived(branch.trim().replace(/\s+/g, '-'))

  async function load() {
    list = await repo.api<Worktree[]>('worktrees')
  }
  /** The runtime confirms each of these in the shell's own dialog. */
  async function run(key: string, work: () => Promise<unknown>) {
    busy = key
    error = ''
    try {
      await work()
      await load()
    } catch (problem) {
      error = (problem as Error).message
    } finally {
      busy = ''
    }
  }
  const create = () =>
    run('create', async () => {
      if (await repo.api('addWorktree', { branch: name, head: repo.status?.head })) branch = ''
    })
  const open = (tree: Worktree) =>
    run(tree.path, async () => {
      const folder = await repo.api<string | null>('openWorktree', {
        path: tree.path,
        head: tree.head,
        branch: tree.branch
      })
      if (!folder) return
      await app.refresh()
      close()
      await app.create(folder)
    })
  const remove = (tree: Worktree) =>
    run(tree.path, () =>
      repo.api('removeWorktree', { path: tree.path, head: tree.head, branch: tree.branch })
    )
  onMount(() => void run('load', async () => {}))
</script>

<Dialog
  title="Worktrees"
  description="Work on another branch in its own folder, without touching this one."
  {close}
  class="w-[min(560px,calc(100vw-32px))]"
>
  <form
    class="flex gap-2"
    onsubmit={(event) => {
      event.preventDefault()
      if (name && !busy) void create()
    }}
  >
    <Input
      bind:value={branch}
      placeholder="New branch name"
      aria-label="New branch name"
      autocomplete="off"
    />
    <Button type="submit" disabled={!name || !!busy}
      >{#if busy === 'create'}<Spinner />{/if}Create worktree</Button
    >
  </form>
  {#if error}<p transition:slide role="alert" class="mt-2 text-sm text-destructive">{error}</p>{/if}
  <ul class="-mx-2 mt-4 flex flex-col">
    {#each list ?? [] as tree, i (tree.path)}
      <li
        animate:flip
        transition:slide
        class="flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-muted"
      >
        <div class="min-w-0 grow">
          <p class="truncate text-sm">
            {tree.branch || (tree.bare ? 'Bare repository' : 'Detached at ' + tree.head.slice(0, 8))}
          </p>
          <p class="truncate font-mono text-2xs text-faint" title={tree.path}>{basename(tree.path)}</p>
        </div>
        {#if tree.locked}<Lock class="size-3.5 text-faint" /><span
            transition:fade
            class="text-xs text-faint">Locked</span
          >{/if}
        {#if tree.current}<span in:fade class="px-2 text-xs text-muted-foreground">Open here</span>
        {:else if tree.prunable}<span in:fade class="px-2 text-xs text-faint">Folder missing</span>
        {:else if tree.available}
          {#if i && !tree.locked}
            <Tip text="Remove">
              {#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove worktree {tree.branch}"
                  disabled={!!busy}
                  onclick={() => remove(tree)}><Trash /></Button
                >{/snippet}
            </Tip>
          {/if}
          <Button variant="secondary" size="sm" disabled={!!busy} onclick={() => open(tree)}
            >Open</Button
          >
        {/if}
      </li>
    {/each}
    {#if !list && !error}<li transition:fade class="flex h-11 items-center justify-center">
        <Spinner />
      </li>{/if}
  </ul>
</Dialog>
