<script lang="ts">
  import Alert from '@lucide/svelte/icons/circle-alert'
  import Check from '@lucide/svelte/icons/circle-check'
  import X from '@lucide/svelte/icons/x'
  import { Button, Dialog } from '$lib/ui'
  import { flip, rise } from '$lib/ui/motion'
  import { app } from '../app.svelte'
  import MediaViewer from '$lib/chat/MediaViewer.svelte'
  import Palette from './Palette.svelte'
  import PasswordDialog from './PasswordDialog.svelte'
  import PathPicker from './PathPicker.svelte'
  import ReviewDialog from './ReviewDialog.svelte'

  const request = $derived(app.interactions[0])
</script>

{#if app.palette}<Palette />{/if}
{#if app.reviewing}<ReviewDialog />{/if}
<MediaViewer />

{#if request}
  {#key request.id}
    {#if request.type === 'confirm'}
      <Dialog
        title={request.title}
        close={() => app.answer(request.id, false)}
        class="w-[min(440px,calc(100vw-32px))]"
      >
        {#if request.detail}<p
            class="text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]"
          >
            {request.detail}
          </p>{/if}
        {#snippet footer()}
          <Button variant="ghost" onclick={() => app.answer(request.id, false)}>Cancel</Button>
          <Button
            variant={request.tone === 'danger' ? 'destructive' : 'default'}
            onclick={() => app.answer(request.id, true)}>{request.confirm ?? 'Continue'}</Button
          >
        {/snippet}
      </Dialog>
    {:else if request.type === 'password'}<PasswordDialog {request} />
    {:else}<PathPicker {request} />{/if}
  {/key}
{/if}

<div
  class="pointer-events-none fixed bottom-10 left-3 z-60 flex w-[268px] flex-col gap-2"
  aria-live="polite"
>
  {#each app.toasts as toast (toast.id)}
    <div
      animate:flip
      in:rise
      out:rise={{ duration: 120 }}
      class="surface-float pointer-events-auto flex items-center gap-2.5 rounded-lg py-2.5 pr-2 pl-3 text-sm"
    >
      {#if toast.tone === 'error'}<Alert
          class="size-4 text-destructive"
        />{:else if toast.tone === 'success'}<Check class="size-4 text-positive" />{/if}
      <p class="min-w-0 grow [overflow-wrap:anywhere]">{toast.text}</p>
      {#if toast.action}<button
          class="shrink-0 font-medium hover:underline"
          onclick={() => {
            toast.action!.run()
            app.dismiss(toast.id)
          }}>{toast.action.label}</button
        >{/if}
      <button
        aria-label="Dismiss"
        class="shrink-0 text-faint hover:text-foreground"
        onclick={() => app.dismiss(toast.id)}><X class="size-4" /></button
      >
    </div>
  {/each}
</div>
