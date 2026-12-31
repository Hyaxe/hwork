<script lang="ts">
  import { Button } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  let {
    dirty,
    busy,
    error,
    discard,
    save,
    disabled = false
  }: {
    dirty: boolean
    busy: boolean
    error: string
    discard: () => void
    save: () => void
    disabled?: boolean
  } = $props()
</script>

<footer class="flex min-h-11 shrink-0 items-center gap-2 border-t px-3 py-2 text-xs">
  {#if error}<span in:fade role="alert" class="max-h-24 grow overflow-auto break-all text-destructive"
      >{error}</span
    >
  {:else if dirty}<span in:fade class="text-waiting">Unsaved changes</span>{/if}
  <Button size="sm" class="ml-auto" variant="ghost" disabled={busy || !dirty} onclick={discard}
    >Discard</Button
  >
  <Button size="sm" data-save-object disabled={busy || !dirty || disabled} onclick={save}
    >{busy ? 'Saving...' : 'Save'}</Button
  >
</footer>
