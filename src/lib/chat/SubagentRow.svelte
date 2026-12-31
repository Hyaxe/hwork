<script lang="ts">
  import Stop from '@lucide/svelte/icons/square'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import Branch from '@lucide/svelte/icons/git-branch'
  import { Button, Spinner, Tip } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { modelName, providerMarks, providerNames } from '$lib/app/format'

  let {
    thread,
    title,
    status,
    stoppable = false
  }: { thread: string; title: string; status?: string; stoppable?: boolean } = $props()
  const row = $derived(app.rows.find((r) => r.id === thread))
  const provider = $derived(row?.provider ?? 0)
  const busy = $derived(row?.status === 'working' || row?.status === 'waiting')
  const label = $derived(
    status
      ? { done: 'Done', failed: 'Failed', stopped: 'Stopped' }[status] || 'Interrupted'
      : row?.status === 'waiting'
        ? 'Needs you'
        : row?.status === 'working'
          ? 'Working'
          : row?.status === 'failed'
            ? 'Failed'
            : 'Finished'
  )
  const tone = $derived(
    label === 'Needs you'
      ? 'text-waiting'
      : label === 'Working'
        ? 'text-working'
        : label === 'Failed'
          ? 'text-destructive'
          : 'text-muted-foreground'
  )
</script>

<div
  class="group/agent flex h-9 min-w-0 items-center rounded-md transition-colors hover:bg-muted"
  data-subagent={thread}
>
  <button
    class="flex h-full min-w-0 grow items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
    disabled={!row}
    onclick={() => app.open(thread)}
  >
    <img
      src={providerMarks[provider]}
      alt={providerNames[provider]}
      class="size-4 shrink-0 object-contain"
    />
    <span class="min-w-0 truncate">{row?.title ?? title}</span>
    <span class="hidden max-w-44 shrink-0 truncate text-xs text-faint sm:block"
      >{row?.model ? modelName(row.model) : providerNames[provider]}</span
    >
    {#if row?.branch}<span
        class="hidden min-w-0 items-center gap-1 text-xs text-faint md:flex"
        title={row.branch}
        ><Branch class="size-3 shrink-0" /><span class="truncate">{row.branch}</span></span
      >{/if}
    <span class={['ml-auto flex shrink-0 items-center gap-1.5 pl-2 text-xs font-medium', tone]}>
      {#if label === 'Working'}<Spinner class="size-3" />{/if}
      {#key label}<span in:fade>{label}</span>{/key}
    </span>
    <Chevron
      class="size-3.5 shrink-0 text-faint transition-transform group-hover/agent:translate-x-0.5"
    />
  </button>
  {#if busy && stoppable}
    <span transition:fade class="mr-1 flex">
      <Tip text="Stop this subagent"
        >{#snippet children({ props })}<Button
            {...props}
            variant="ghost"
            size="icon-xs"
            aria-label="Stop {row?.title ?? title}"
            onclick={() => app.act('stop', {}, thread)}><Stop class="size-2.5 fill-current" /></Button
          >{/snippet}</Tip
      >
    </span>
  {/if}
</div>
