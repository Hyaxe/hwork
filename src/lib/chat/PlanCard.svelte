<script lang="ts">
  import { slide } from '$lib/ui/motion'
  import Check from '@lucide/svelte/icons/check'
  import Circle from '@lucide/svelte/icons/circle-dashed'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import { Spinner } from '$lib/ui'
  import type { ItemOf } from '$lib/app/types'
  let { plan }: { plan: ItemOf<'plan'> } = $props()
  let open = $state(false)
  const done = $derived(plan.steps.filter((s) => s.status === 'done').length)
  const now = $derived(
    plan.steps.find((s) => s.status === 'running') ??
      plan.steps.find((s) => s.status === 'pending') ??
      plan.steps.at(-1)
  )
</script>

<!-- Sits on the composer while a turn runs, so progress stays visible without scrolling. -->
<div class="border-b px-1.5 py-1 text-sm">
  <button
    class="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    <span class="text-xs text-muted-foreground tabular">{done}/{plan.steps.length}</span>
    <span class="min-w-0 truncate">{now?.text}</span>
    <Chevron class={['ml-auto size-3.5 text-faint transition-transform', !open && 'rotate-180']} />
  </button>
  {#if open}
    <ol transition:slide class="max-h-52 overflow-y-auto pb-1">
      {#each plan.steps as step}
        <li class="flex items-start gap-2 px-2 py-1">
          <span class="grid size-[18px] shrink-0 place-items-center"
            >{#if step.status === 'done'}<Check
                class="size-3.5 text-positive"
              />{:else if step.status === 'running'}<Spinner />{:else}<Circle
                class="size-3.5 text-faint"
              />{/if}</span
          >
          <span
            class={step.status === 'done'
              ? 'text-muted-foreground'
              : step.status === 'running'
                ? 'text-foreground'
                : 'text-secondary-foreground'}>{step.text}</span
          >
        </li>
      {/each}
    </ol>
  {/if}
</div>
