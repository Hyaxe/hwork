<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy'
  import Check from '@lucide/svelte/icons/check'
  import { Button, Tip } from '$lib/ui'
  let { command }: { command: string } = $props()
  let copied = $state(false)
  async function copy() {
    await navigator.clipboard.writeText(command)
    copied = true
    setTimeout(() => (copied = false), 1500)
  }
</script>

<div class="flex h-8 min-w-0 items-center gap-1 rounded-md bg-well pr-0.5 pl-3">
  <code class="min-w-0 grow truncate font-mono text-xs select-text" title={command}>{command}</code>
  <Tip text={copied ? 'Copied' : 'Copy command'}>
    {#snippet children({ props })}<Button
        {...props}
        variant="ghost"
        size="icon-sm"
        aria-label="Copy command"
        onclick={copy}
        >{#if copied}<Check />{:else}<Copy />{/if}</Button
      >{/snippet}
  </Tip>
</div>
