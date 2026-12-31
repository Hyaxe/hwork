<script lang="ts">
  import Branch from '@lucide/svelte/icons/git-branch'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Check from '@lucide/svelte/icons/check'
  import Plus from '@lucide/svelte/icons/plus'
  import { Popover } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import type { Repository } from './state.svelte'

  let { repo }: { repo: Repository } = $props()
  let open = $state(false)
  let query = $state('')
  let index = $state(0)
  let list = $state<HTMLElement>()

  /** Git does not allow spaces, so typed ones become dashes. */
  const name = $derived(query.trim().replace(/\s+/g, '-'))
  const matches = $derived(
    repo.branches
      .filter((b) => b.toLowerCase().includes(name.toLowerCase()))
      .sort((a, b) => Number(b === repo.status?.branch) - Number(a === repo.status?.branch))
  )
  const creates = $derived(!!name && !repo.branches.includes(name))
  const total = $derived(matches.length + Number(creates))

  $effect(() => {
    void query
    index = 0
  })
  async function pick(at: number) {
    const branch = matches[at]
    open = false
    if (branch === repo.status?.branch) return
    const target = branch ?? name
    const done = await repo.run(branch ? 'Switching' : 'Creating branch', () =>
      repo.api(branch ? 'switch' : 'branch', { branch: target })
    )
    if (done) repo.history = undefined
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (total) index = (index + (event.key === 'ArrowDown' ? 1 : total - 1)) % total
      list?.children[index]?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && total) {
      event.preventDefault()
      void pick(index)
    }
  }
</script>

<Popover.Root bind:open onOpenChange={(value) => value && (query = '')}>
  <Popover.Trigger
    class="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium transition-colors hover:bg-accent aria-expanded:bg-accent"
    aria-label="Branch {repo.status?.branch}"
    disabled={!!repo.busy}
  >
    <Branch class="size-3.5 text-muted-foreground" /><span class="truncate"
      >{repo.detached ? repo.status?.head.slice(0, 8) : repo.status?.branch}</span
    ><Chevron class="size-3.5 text-faint" />
  </Popover.Trigger>
  <Popover.Content align="start" class="w-72 p-0">
    <!-- svelte-ignore a11y_autofocus -->
    <input
      autofocus
      bind:value={query}
      onkeydown={keydown}
      placeholder="Find or create a branch"
      aria-label="Find or create a branch"
      class="h-10 w-full border-b bg-transparent px-3 text-sm outline-none placeholder:text-faint"
    />
    <div bind:this={list} role="listbox" aria-label="Branches" class="max-h-72 overflow-y-auto p-1">
      {#each matches as branch, i (branch)}
        <button
          role="option"
          aria-selected={i === index}
          class={[
            'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm',
            i === index ? 'bg-accent text-foreground' : 'text-secondary-foreground'
          ]}
          onpointermove={() => (index = i)}
          onclick={() => pick(i)}
          ><span class="truncate">{branch}</span>{#if branch === repo.status?.branch}<Check
              class="ml-auto size-4 text-muted-foreground"
            />{/if}</button
        >
      {/each}
      {#if creates}
        <button
          transition:fade
          role="option"
          aria-selected={index === matches.length}
          class={[
            'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm',
            index === matches.length ? 'bg-accent text-foreground' : 'text-secondary-foreground'
          ]}
          onpointermove={() => (index = matches.length)}
          onclick={() => pick(matches.length)}
          ><Plus class="size-4 text-muted-foreground" /><span class="truncate"
            >Create <span class="font-medium text-foreground">{name}</span></span
          ></button
        >
      {/if}
      {#if !total}<p transition:slide class="px-2 py-3 text-center text-sm text-muted-foreground">
          No branches yet. Make a first commit.
        </p>{/if}
    </div>
    {#if creates && repo.count}
      <p transition:slide class="border-t px-3 py-2 text-xs text-muted-foreground">
        Uncommitted changes come with you.
      </p>
    {/if}
  </Popover.Content>
</Popover.Root>
