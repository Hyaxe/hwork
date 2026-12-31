<script lang="ts">
  import Server from '@lucide/svelte/icons/server'
  import Database from '@lucide/svelte/icons/database'
  import { Button, Empty, Select } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { until } from '$lib/app/format'
  import type { Resource } from '$lib/app/types'

  const grantOf = (r: Resource) =>
    app.grants.find((g) => g.kind === r.kind && g.resource === r.id && g.expires > app.now)
  const options = [
    { value: 'ask', label: 'Ask me' },
    { value: 'read', label: 'Can read' },
    { value: 'write', label: 'Can write' }
  ]
</script>

<!-- What this chat may touch. "Ask me" is the default: the agent still sees the name and requests access when it needs it. -->
<div>
  <header class="px-4 pt-3 pb-2">
    <h3 class="text-sm font-medium">What this chat can use</h3>
    <p class="mt-0.5 text-xs text-muted-foreground">
      Access lasts one hour and applies only to this thread.
    </p>
  </header>
  <div class="max-h-96 overflow-y-auto px-2 pb-2">
    {#each app.resources as resource (resource.kind + resource.id)}
      {@const grant = grantOf(resource)}
      <div
        animate:flip
        transition:slide
        class="flex min-h-10 items-center gap-2.5 rounded-md px-2 py-1"
      >
        {#if resource.kind === 'servers'}<Server class="size-4 text-muted-foreground" />{:else}<Database
            class="size-4 text-muted-foreground"
          />{/if}
        <span class="min-w-0 grow">
          <span class="flex items-center gap-2 text-sm"
            ><span class="truncate">{resource.name}</span
            >{#if resource.environment === 'production'}<span
                transition:fade
                class="text-xs text-waiting">production</span
              >{/if}</span
          >
          <span class="block truncate text-xs text-faint"
            >{grant ? 'Expires in ' + until(grant.expires, app.now) : resource.detail}</span
          >
        </span>
        <Select
          class="h-7 w-28 text-xs"
          aria-label="Access to {resource.name}"
          {options}
          value={grant?.level ?? 'ask'}
          onChange={(value) =>
            app.setGrant(resource, value === 'ask' ? null : (value as 'read' | 'write'))}
        />
      </div>
    {:else}
      <Empty
        title="Nothing connected yet"
        text="Add a server or a database once and any chat can ask to use it."
      >
        <Button size="sm" variant="secondary" onclick={() => app.go('servers')}>Add a server</Button>
        <Button size="sm" variant="secondary" onclick={() => app.go('databases')}>Add a database</Button
        >
      </Empty>
    {/each}
  </div>
</div>
