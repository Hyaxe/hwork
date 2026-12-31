<script lang="ts">
  import { Button, Dialog } from '$lib/ui'
  import { slide } from '$lib/ui/motion'
  import type { Asker, Question } from './asker.svelte'
  let { asker }: { asker: Asker } = $props()
  // The last question stays rendered while the dialog fades out.
  let shown = $state<Question | null>(null)
  /** Enter answers yes, except when the answer destroys something. */
  function focus(node: HTMLElement) {
    const timer = setTimeout(() =>
      node
        .querySelector<HTMLElement>(shown?.tone === 'danger' ? 'button' : 'button:last-child')
        ?.focus()
    )
    return () => clearTimeout(timer)
  }
  $effect(() => {
    if (asker.question) shown = asker.question
  })
</script>

{#if shown}
  <Dialog
    open={!!asker.question}
    title={shown.title}
    description={shown.detail}
    close={() => asker.answer(false)}
    class="w-[min(440px,calc(100vw-32px))]"
  >
    {#if shown.code}
      <pre
        transition:slide
        class="max-h-56 overflow-auto rounded-md bg-well p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{shown.code}</pre>
    {/if}
    {#snippet footer()}
      <div class="flex gap-2" {@attach focus}>
        <Button variant="ghost" onclick={() => asker.answer(false)}>Cancel</Button>
        <Button
          variant={shown?.tone === 'danger' ? 'destructive' : 'default'}
          onclick={() => asker.answer(true)}>{shown?.confirm}</Button
        >
      </div>
    {/snippet}
  </Dialog>
{/if}
