<script lang="ts">
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import { slide } from '$lib/ui/motion'
  import type { Turn } from '$lib/app/types'
  import Markdown from './Markdown.svelte'
  import SubagentRow from './SubagentRow.svelte'

  /** Stands where the user's message would be: these turns start when subagents report back. */
  let { turn }: { turn: Turn } = $props()
  let open = $state(false)
  const reports = $derived(turn.reports ?? [])
</script>

<section aria-label="Subagent reports" class="mt-4 mb-3 rounded-xl border bg-card/60 p-1">
  <button
    class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    {reports.length === 1 ? 'A subagent reported back' : reports.length + ' subagents reported back'}
    <span class="ml-auto text-xs text-faint">{open ? 'Hide reports' : 'Read reports'}</span>
    <Chevron class={['size-3.5 text-faint transition-transform', open && 'rotate-90']} />
  </button>
  {#each reports as report (report.thread)}<SubagentRow {...report} />{/each}
  {#if open}
    <div
      transition:slide
      class="max-h-96 overflow-y-auto border-t px-3 py-2 [--chat-size:var(--ui-size)]"
    >
      <Markdown text={turn.prompt} />
    </div>
  {/if}
</section>
