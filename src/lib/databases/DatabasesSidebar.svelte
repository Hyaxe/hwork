<script lang="ts">
  import { onMount } from 'svelte'
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import Plus from '@lucide/svelte/icons/plus'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Database from '@lucide/svelte/icons/database'
  import { Button, Empty, Skeleton, Spinner, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import ConnectionNode from './ConnectionNode.svelte'
  import SearchResults from './SearchResults.svelte'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { databases } from './state.svelte'

  let input = $state<HTMLInputElement>()
  let list = $state<HTMLElement>()
  let closed = $state<Record<string, boolean>>({})

  onMount(() => void databases.start())
  $effect(() => {
    const focus = databases.focus
    if (focus?.target !== 'search' || Date.now() - focus.at > 1000) return
    requestAnimationFrame(() => input?.focus())
  })
  const groups = $derived.by(() => {
    const names = [...new Set(databases.profiles.map((p) => p.folder))].sort(
      (a, b) => Number(!a) - Number(!b) || a.localeCompare(b)
    )
    return names.map((name) => ({
      name,
      profiles: databases.profiles.filter((p) => p.folder === name)
    }))
  })
  const rows = () => [...(list?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]

  function keydown(event: KeyboardEvent) {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')
    if (!row || event.ctrlKey || event.altKey || event.metaKey) return
    const all = rows()
    const index = all.indexOf(row)
    const go = (next?: HTMLElement) => {
      event.preventDefault()
      next?.focus()
    }
    if (event.key === 'ArrowDown') go(all[index + 1])
    else if (event.key === 'ArrowUp') index ? go(all[index - 1]) : go(input)
    else if (event.key === 'ArrowRight' && row.ariaExpanded === 'false') {
      event.preventDefault()
      row.dispatchEvent(new CustomEvent('expand'))
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (row.ariaExpanded === 'true') row.dispatchEvent(new CustomEvent('expand'))
      else {
        const depth = Number(row.dataset.row)
        all
          .slice(0, index)
          .findLast((r) => Number(r.dataset.row) < depth)
          ?.focus()
      }
    } else if (event.key === 'Escape') go(input)
  }
</script>

<div class="flex shrink-0 items-center gap-1 px-2 pb-2">
  <label
    class="flex h-8 min-w-0 grow items-center gap-2 rounded-md px-2 text-muted-foreground transition-colors focus-within:bg-muted hover:bg-muted"
    title="Connections, tables, columns, saved queries and history (Alt S)"
  >
    {#if databases.searching}<Spinner class="mx-px text-muted-foreground" />{:else}<Search
        class="size-4"
      />{/if}
    <input
      bind:this={input}
      value={databases.query}
      oninput={(e) => databases.type(e.currentTarget.value)}
      placeholder="Find objects and queries"
      aria-label="Find connections, tables, columns and queries"
      class="w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
      onkeydown={(e) => {
        if (e.key === 'Escape') databases.type('')
        if (e.key === 'Enter') rows()[0]?.click()
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          rows()[0]?.focus()
        }
      }}
    />
    {#if databases.query}<button
        transition:fade
        aria-label="Clear search"
        class="text-faint hover:text-foreground"
        onclick={() => databases.type('')}><X class="size-3.5" /></button
      >{/if}
  </label>
  <Tip text="New connection" keys={preferences.keys('connect')}>
    {#snippet children({ props })}<Button
        {...props}
        variant="ghost"
        size="icon"
        aria-label="New connection"
        onclick={() => (databases.dialog = { kind: 'connection' })}><Plus /></Button
      >{/snippet}
  </Tip>
</div>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={list} class="min-h-0 grow overflow-y-auto px-2 pb-3" onkeydown={keydown}>
  {#if databases.query.trim()}
    <SearchResults />
  {:else if databases.failure}
    <div in:fade class="flex flex-col items-start gap-2 px-2 py-2 text-xs">
      <p class="text-destructive">{databases.failure}</p>
      <Button variant="secondary" size="xs" onclick={() => databases.refresh()}>Try again</Button>
    </div>
  {:else if !databases.loaded}
    {#each [72, 56, 64] as width (width)}<div class="flex h-[34px] items-center px-2">
        <Skeleton class="h-3" style="width:{width}%" />
      </div>{/each}
  {:else}
    {#each groups as group (group.name)}
      {#if group.name}
        <button
          in:fade
          class="mt-2 flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground first:mt-0 hover:text-foreground"
          aria-expanded={!closed[group.name]}
          onclick={() => (closed[group.name] = !closed[group.name])}
          ><span class="truncate">{group.name}</span><Chevron
            class={[
              'ml-auto size-3.5 text-faint transition-transform',
              closed[group.name] && '-rotate-90'
            ]}
          /></button
        >
      {:else if groups.length > 1}<div
          in:fade
          class="mt-2 flex h-7 items-center px-2 text-xs font-medium text-muted-foreground"
        >
          Other
        </div>{/if}
      {#if !closed[group.name]}
        <div transition:slide>
          {#each group.profiles as profile (profile.id)}<div animate:flip transition:slide>
              <ConnectionNode {profile} />
            </div>{/each}
        </div>
      {/if}
    {:else}
      <Empty icon={Database} title="No connections yet">
        <Button
          size="sm"
          variant="secondary"
          onclick={() => (databases.dialog = { kind: 'connection' })}>New connection</Button
        >
      </Empty>
    {/each}
  {/if}
</div>
