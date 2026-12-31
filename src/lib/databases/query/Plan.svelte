<script lang="ts">
  import type { QueryPlan, PlanNode } from 'common/interfaces/explain'
  import { fade } from '$lib/ui/motion'
  const time = (value: number) => value.toLocaleString('en', { maximumFractionDigits: 3 }) + ' ms'
  let { plan }: { plan: QueryPlan } = $props()
</script>

{#snippet step(node: PlanNode)}
  <details open class="ml-3 border-l pl-3">
    <summary class="cursor-pointer py-1 text-foreground">
      {node.operation}
      <span class="font-mono text-secondary-foreground">{node.object ?? ''} {node.index ?? ''}</span>
      <span class="ml-2 text-faint tabular"
        >{[
          node.estimatedRows != null ? 'Estimated ' + node.estimatedRows + ' rows' : '',
          node.actualRows != null ? node.actualRows + ' rows' : '',
          node.cost != null ? 'Cost ' + node.cost : '',
          node.actualTime != null ? time(node.actualTime) : '',
          node.loops != null ? node.loops + ' loops' : ''
        ]
          .filter(Boolean)
          .join(' · ')}</span
      >
    </summary>
    {#each node.details as detail, i (i)}
      <p in:fade class="ml-4 select-text">
        {detail.label} <span class="font-mono text-secondary-foreground">{detail.value}</span>
      </p>
    {/each}
    {#each node.children as child (child)}{@render step(child)}{/each}
  </details>
{/snippet}

<div in:fade class="overflow-auto p-3 text-xs leading-5 text-muted-foreground">
  <p class="mb-2 font-medium">
    {plan.analyzed ? 'Analyzed plan' : 'Execution plan'}
    {plan.executionTime != null ? time(plan.executionTime) : ''}
  </p>
  {@render step(plan.root)}
</div>
