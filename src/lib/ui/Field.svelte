<script lang="ts">
  import type { Snippet } from 'svelte'
  import { cn } from './utils'
  let {
    label,
    hint,
    error,
    class: className,
    children
  }: {
    label: string
    hint?: string
    error?: string
    class?: string
    children: Snippet<[string]>
  } = $props()
  const id = $props.id()
</script>

<div class={cn('flex min-w-0 flex-col gap-1.5', className)}>
  <label for={id} class="text-xs font-medium text-secondary-foreground">{label}</label>
  {@render children(id)}
  {#if error}<p class="text-xs text-destructive">{error}</p>{:else if hint}<p
      class="text-xs text-muted-foreground"
    >
      {hint}
    </p>{/if}
</div>
