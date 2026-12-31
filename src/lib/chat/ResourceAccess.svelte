<script lang="ts">
  import Search from '@lucide/svelte/icons/search'
  import Server from '@lucide/svelte/icons/server'
  import Database from '@lucide/svelte/icons/database'
  import { Button, Empty, Select } from '$lib/ui'
  import { fade, flip } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { until } from '$lib/app/format'
  import type { Grant, Resource } from '$lib/app/types'

  type Entry =
    | { key: string; kind: 'heading'; name: string; count: number }
    | { key: string; kind: 'row'; resource: Resource; grant?: Grant }
    | { key: string; kind: 'more'; section: string; count: number }

  /** Rows of a section before "Show all". */
  const limit = 6
  let filter = $state('')
  let full = $state<Record<string, boolean>>({})
  let list = $state<HTMLElement>()

  /** Chats only read the files of a server without a terminal or a desktop. */
  const options = ({ kind, protocol = 'ssh' }: Resource) => [
    { value: 'ask', label: 'Ask me' },
    { value: 'read', label: protocol === 'rdp' ? 'Can look' : 'Can read' },
    ...(protocol === 'rdp'
      ? [{ value: 'write', label: 'Can control' }]
      : protocol === 'ssh'
        ? [{ value: 'write', label: kind === 'servers' ? 'Can run' : 'Can write' }]
        : [])
  ]
  const grantOf = (r: Resource) =>
    app.grants.find((g) => g.kind === r.kind && g.resource === r.id && g.expires > app.now)
  const matches = $derived.by(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
    return app.resources
      .filter((r) => {
        const text = [r.name, r.detail, r.environment, r.labels].join(' ').toLowerCase()
        return words.every((word) => text.includes(word))
      })
      .sort(
        (a, b) =>
          Number(b.connected) - Number(a.connected) ||
          a.name.localeCompare(b.name, undefined, { numeric: true })
      )
  })
  /** One flat list, so a row that gets access moves to the top instead of being made again. */
  const entries = $derived.by(() => {
    const row = (resource: Resource): Entry => ({
      key: resource.kind + ':' + resource.id,
      kind: 'row',
      resource,
      grant: grantOf(resource)
    })
    const used = matches.filter(grantOf)
    const result: Entry[] = []
    if (used.length)
      result.push(
        { key: 'used', kind: 'heading', name: 'In use', count: used.length },
        ...used.map(row)
      )
    for (const [kind, name] of [
      ['servers', 'Servers'],
      ['databases', 'Databases']
    ]) {
      const rest = matches.filter((r) => r.kind === kind && !grantOf(r))
      if (!rest.length) continue
      const shown = full[kind] || rest.length <= limit + 1 ? rest : rest.slice(0, limit)
      result.push({ key: kind, kind: 'heading', name, count: rest.length }, ...shown.map(row))
      if (shown.length < rest.length)
        result.push({ key: kind + '-more', kind: 'more', section: kind, count: rest.length })
    }
    return result
  })
</script>

<!-- What this chat may touch. "Ask me" is the default: the agent still sees the name and requests access when it needs it. -->
<div class="flex min-h-0 grow flex-col">
  <header class="shrink-0 px-4 pt-3 pb-2">
    <h3 class="text-sm font-medium">What this chat can use</h3>
    <p class="mt-0.5 text-xs text-muted-foreground">
      Access lasts one hour and applies only to this thread.
    </p>
  </header>
  {#if app.resources.length > 6}
    <label
      class="mx-2 mb-1 flex h-8 shrink-0 items-center gap-2 rounded-md bg-muted px-2 text-muted-foreground"
    >
      <Search class="size-4" />
      <input
        bind:value={filter}
        placeholder="Find by name, address, folder or tag"
        aria-label="Find a server or database"
        class="w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-faint"
        onkeydown={(event) => {
          if (event.key === 'Escape' && filter) {
            event.preventDefault()
            event.stopPropagation()
            filter = ''
          } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
            event.preventDefault()
            list?.querySelector<HTMLElement>('[data-slot=select-trigger]')?.focus()
          }
        }}
      />
    </label>
  {/if}
  <div bind:this={list} class="min-h-0 grow overflow-y-auto px-2 pb-2">
    {#each entries as entry (entry.key)}
      <div animate:flip>
        {#if entry.kind === 'heading'}
          <h4 class="flex h-7 items-center px-2 text-xs font-medium text-muted-foreground">
            {entry.name}<span class="ml-auto text-faint tabular">{entry.count}</span>
          </h4>
        {:else if entry.kind === 'more'}
          <Button
            variant="ghost"
            size="sm"
            class="w-full justify-start px-2 text-muted-foreground"
            onclick={() => (full[entry.section] = true)}>Show all {entry.count}</Button
          >
        {:else}
          {@const { resource, grant } = entry}
          <div
            class="flex h-8 items-center gap-2 rounded-md pr-0.5 pl-2 hover:bg-muted"
            title={resource.detail}
            data-resource={resource.id}
          >
            {#if resource.kind === 'servers'}<Server
                class="size-4 shrink-0 text-muted-foreground"
              />{:else}<Database class="size-4 shrink-0 text-muted-foreground" />{/if}
            <span class="max-w-[60%] shrink-0 truncate text-sm">{resource.name}</span>
            {#if resource.environment === 'production'}<span class="shrink-0 text-xs text-waiting"
                >production</span
              >{/if}
            <span class="min-w-0 grow truncate text-xs text-faint"
              >{grant ? until(grant.expires, app.now) + ' left' : resource.detail}</span
            >
            <Select
              class={[
                'h-7 shrink-0 gap-1 bg-transparent px-1.5 text-xs shadow-none',
                !grant && 'text-muted-foreground',
                grant?.level === 'write' && 'text-waiting'
              ]
                .filter(Boolean)
                .join(' ')}
              aria-label="Access to {resource.name}"
              options={options(resource)}
              value={grant?.level ?? 'ask'}
              onChange={(value) =>
                app.setGrant(resource, value === 'ask' ? null : (value as 'read' | 'write'))}
            />
          </div>
        {/if}
      </div>
    {:else}
      {#if app.resources.length}
        <p in:fade class="px-2 py-6 text-center text-sm text-muted-foreground">
          Nothing matches “{filter}”.
        </p>
      {:else}
        <Empty
          title="Nothing connected yet"
          text="Add a server or a database once and any chat can ask to use it."
        >
          <Button size="sm" variant="secondary" onclick={() => app.go('servers')}>Add a server</Button>
          <Button size="sm" variant="secondary" onclick={() => app.go('databases')}
            >Add a database</Button
          >
        </Empty>
      {/if}
    {/each}
  </div>
</div>
