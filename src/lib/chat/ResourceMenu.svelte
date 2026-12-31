<script lang="ts">
  import Server from '@lucide/svelte/icons/server'
  import Database from '@lucide/svelte/icons/database'
  import Plug from '@lucide/svelte/icons/plug'
  import { Popover } from '$lib/ui'
  import { fade, flip, pop } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import ResourceAccess from './ResourceAccess.svelte'

  const granted = $derived(
    app.grants
      .filter((g) => g.expires > app.now)
      .flatMap((g) => {
        const resource = app.resources.find((r) => r.kind === g.kind && r.id === g.resource)
        return resource ? [{ ...resource, level: g.level }] : []
      })
  )
</script>

<Popover.Root>
  <Popover.Trigger
    class="flex h-6 min-w-0 items-center gap-2.5 rounded-md px-1.5 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
  >
    {#each granted.slice(0, 3) as resource (resource.kind + resource.id)}
      <span
        animate:flip
        transition:pop
        class="flex min-w-0 items-center gap-1.5 text-secondary-foreground"
        >{#if resource.kind === 'servers'}<Server class="size-3.5 shrink-0" />{:else}<Database
            class="size-3.5 shrink-0"
          />{/if}<span class="truncate">{resource.name}</span>{#if resource.level === 'write'}<span
            transition:fade
            class="text-waiting">write</span
          >{/if}</span
      >
    {:else}<Plug class="size-3.5 shrink-0" /><span class="whitespace-nowrap @max-[420px]:hidden"
        >Servers and databases</span
      ><span class="hidden @max-[420px]:inline">Access</span>{/each}
    {#if granted.length > 3}+{granted.length - 3}{/if}
  </Popover.Trigger>
  <Popover.Content
    align="end"
    side="top"
    class="flex max-h-[min(34rem,var(--bits-popover-content-available-height))] w-96 flex-col p-0"
    ><ResourceAccess /></Popover.Content
  >
</Popover.Root>
