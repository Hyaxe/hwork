<script lang="ts">
  import { fade, flip, slide } from '$lib/ui/motion'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import DiffView from '$lib/git/DiffView.svelte'
  import type { FileChange } from '$lib/app/types'

  let {
    files,
    status = 'done',
    open: initial = false
  }: { files: FileChange[]; status?: string; open?: boolean } = $props()
  // svelte-ignore state_referenced_locally
  let open = $state<Record<string, boolean>>(initial && files[0] ? { [files[0].path]: true } : {})
  const split = (path: string) => {
    const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
    return [path.slice(0, at + 1), path.slice(at + 1)]
  }
  const verb = $derived(
    { failed: 'Edit failed', declined: 'Edit declined', running: 'Editing' }[status] ?? ''
  )
</script>

<div class="my-3 overflow-hidden rounded-lg border">
  {#if verb}<p transition:slide class="border-b px-3 py-1.5 text-xs text-muted-foreground">
      {verb}
    </p>{/if}
  {#each files as file (file.path)}
    {@const [folder, name] = split(file.path)}
    <div animate:flip transition:slide class="border-b last:border-b-0">
      <button
        class="flex h-9 w-full min-w-0 items-center gap-2 px-2.5 text-left font-mono text-xs transition-colors hover:bg-muted"
        aria-expanded={!!open[file.path]}
        onclick={() => (open[file.path] = !open[file.path])}
      >
        <Chevron
          class={['size-3.5 shrink-0 text-faint transition-transform', open[file.path] && 'rotate-90']}
        />
        <span class="flex min-w-0"
          ><span class="truncate text-faint">{folder}</span><span class="shrink-0 text-foreground"
            >{name}</span
          ></span
        >
        {#if file.change !== 'update'}<span in:fade class="font-sans text-faint"
            >{file.change === 'add' ? 'new' : 'deleted'}</span
          >{/if}
        <span class="ml-auto flex shrink-0 gap-2 tabular">
          {#if file.added}<span in:fade class="text-positive">+{file.added}</span>{/if}
          {#if file.removed}<span in:fade class="text-destructive">−{file.removed}</span>{/if}
        </span>
      </button>
      {#if open[file.path]}
        <div transition:slide class="max-h-[460px] overflow-auto border-t bg-well">
          <DiffView diff={file.diff} path={file.path} compact />
        </div>
      {/if}
    </div>
  {/each}
</div>
