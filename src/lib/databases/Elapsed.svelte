<script lang="ts">
  import { onMount } from 'svelte'
  let { since }: { since: number } = $props()
  let now = $state(Date.now())
  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 100)
    return () => clearInterval(timer)
  })
  const ms = $derived(Math.max(0, now - since))
</script>

<span class="tabular"
  >{ms < 60000
    ? (ms / 1000).toFixed(1) + ' s'
    : Math.floor(ms / 60000) + ' min ' + Math.floor((ms % 60000) / 1000) + ' s'}</span
>
