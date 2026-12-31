<script lang="ts">
  import { Button, Dialog } from '$lib/ui'
  let {
    title,
    text,
    action,
    danger = false,
    run,
    close
  }: {
    title: string
    text: string
    action: string
    danger?: boolean
    run: () => unknown
    close: () => void
  } = $props()
  let busy = $state(false)
  async function confirm() {
    busy = true
    await run()
    busy = false
    close()
  }
</script>

<Dialog {title} description={text} {close} class="w-[min(420px,calc(100vw-32px))]">
  {#snippet children()}{/snippet}
  {#snippet footer()}
    <Button variant="ghost" onclick={close}>Cancel</Button>
    <Button variant={danger ? 'destructive' : 'default'} disabled={busy} onclick={confirm}
      >{action}</Button
    >
  {/snippet}
</Dialog>
