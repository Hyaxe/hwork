<script lang="ts">
  import Bot from '@lucide/svelte/icons/bot'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import SubagentRow from './SubagentRow.svelte'

  let open = $state(true)
  const rows = $derived(
    app.children(app.selected).filter((r) => r.status === 'working' || r.status === 'waiting')
  )
  const waiting = $derived(rows.filter((r) => r.status === 'waiting').length)
</script>

{#if rows.length}
  <section
    transition:slide
    aria-label="Running subagents"
    class="mb-2 overflow-hidden rounded-xl border bg-card/60"
  >
    <button
      class="flex h-9 w-full items-center gap-2 px-3 text-sm text-muted-foreground transition-colors hover:text-foreground"
      aria-expanded={open}
      onclick={() => (open = !open)}
    >
      <Bot class="size-4 text-faint" />
      <span class="tabular"
        >{rows.length === 1 ? '1 subagent running' : rows.length + ' subagents running'}</span
      >
      {#if waiting}<span transition:fade class="text-xs font-medium text-waiting tabular"
          >{waiting} need{waiting === 1 ? 's' : ''} you</span
        >{/if}
      <Chevron class={['ml-auto size-3.5 text-faint transition-transform', !open && '-rotate-90']} />
    </button>
    {#if open}
      <div transition:slide class="max-h-52 overflow-y-auto px-1 pb-1">
        {#each rows as row (row.id)}
          <div animate:flip transition:slide>
            <SubagentRow thread={row.id} title={row.title} stoppable />
          </div>
        {/each}
      </div>
    {/if}
  </section>
{/if}
