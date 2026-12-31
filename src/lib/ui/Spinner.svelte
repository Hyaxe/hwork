<script lang="ts">
  import { cn } from './utils'
  let { class: className }: { class?: string } = $props()
</script>

<svg
  viewBox="0 0 16 16"
  class={cn('size-3.5 shrink-0 animate-spin text-working [animation-duration:1.6s]', className)}
  aria-hidden="true"
>
  <circle
    cx="8"
    cy="8"
    r="6.2"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-dasharray="3.1 2.46"
    stroke-linecap="round"
  />
</svg>
