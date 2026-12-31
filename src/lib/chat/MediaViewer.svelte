<script lang="ts">
  import { Dialog } from 'bits-ui'
  import Left from '@lucide/svelte/icons/chevron-left'
  import Right from '@lucide/svelte/icons/chevron-right'
  import X from '@lucide/svelte/icons/x'
  import { Button } from '$lib/ui'
  import { fade, pop } from '$lib/ui/motion'
  import { nameOf } from './media'
  import { viewer } from './viewer.svelte'

  const item = $derived(viewer.current)
  const many = $derived(viewer.items.length > 1)
  let failed = $state(false)
  let scale = $state(1)
  let x = $state(0)
  let y = $state(0)
  let drag: { x: number; y: number } | null = null
  let moved = false

  $effect(() => {
    void item
    failed = false
    fit()
  })
  function fit() {
    scale = 1
    x = y = 0
  }
  /** Keeps the point under the pointer where it is. Distances are from the centre of the window. */
  function zoom(next: number, event?: MouseEvent) {
    next = Math.min(8, Math.max(1, next))
    if (next === 1) return fit()
    const px = event ? event.clientX - innerWidth / 2 : 0
    const py = event ? event.clientY - innerHeight / 2 : 0
    x = px - ((px - x) * next) / scale
    y = py - ((py - y) * next) / scale
    scale = next
  }
  function keydown(event: KeyboardEvent) {
    const run = {
      ArrowLeft: () => many && viewer.step(-1),
      ArrowRight: () => many && viewer.step(1),
      '+': () => zoom(scale * 1.4),
      '=': () => zoom(scale * 1.4),
      '-': () => zoom(scale / 1.4),
      '0': fit
    }[event.key]
    if (!run || event.ctrlKey || event.altKey || event.metaKey) return
    event.preventDefault()
    event.stopPropagation()
    run()
  }
</script>

<Dialog.Root open={!!item} onOpenChange={(open) => !open && viewer.close()}>
  <Dialog.Portal>
    <Dialog.Overlay forceMount>
      {#snippet child({ props, open })}{#if open}<div
            {...props}
            transition:fade
            class="fixed inset-0 z-50 bg-black/85"
          ></div>{/if}{/snippet}
    </Dialog.Overlay>
    <Dialog.Content forceMount onkeydown={keydown}>
      {#snippet child({ props, open })}
        {#if open && item}
          <div
            {...props}
            transition:fade
            data-viewer
            class="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden outline-none"
          >
            <Dialog.Title class="sr-only">Image preview</Dialog.Title>
            <div
              role="presentation"
              class="grid min-h-0 w-full grow place-items-center overflow-hidden px-4 pt-12 sm:px-16"
              onclick={(event) => event.target === event.currentTarget && viewer.close()}
              onwheel={(event) => {
                event.preventDefault()
                zoom(scale * (event.deltaY < 0 ? 1.2 : 1 / 1.2), event)
              }}
            >
              {#key item}
                {#if failed}
                  <p in:fade role="alert" class="text-sm text-white/80">
                    Image unavailable. The file may have been moved or deleted.
                  </p>
                {:else}
                  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                  <img
                    in:pop
                    src={item.url}
                    alt={item.alt}
                    draggable="false"
                    referrerpolicy="no-referrer"
                    class={[
                      'max-h-[calc(100dvh-7rem)] max-w-full touch-none rounded-lg object-contain select-none',
                      scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                    ]}
                    style:translate="{x}px {y}px"
                    style:scale
                    onerror={() => (failed = true)}
                    onpointerdown={(event) => {
                      drag = { x: event.clientX - x, y: event.clientY - y }
                      moved = false
                      event.currentTarget.setPointerCapture(event.pointerId)
                    }}
                    onpointermove={(event) => {
                      if (!drag || scale === 1) return
                      const next = { x: event.clientX - drag.x, y: event.clientY - drag.y }
                      if (Math.hypot(next.x - x, next.y - y) > 2) moved = true
                      x = next.x
                      y = next.y
                    }}
                    onpointerup={() => (drag = null)}
                    onpointercancel={() => (drag = null)}
                    onclick={(event) => !moved && zoom(scale > 1 ? 1 : 2.5, event)}
                  />
                {/if}
              {/key}
            </div>
            <p class="z-10 max-w-full truncate px-6 py-3 text-xs text-white/80" aria-live="polite">
              {item.alt.trim() || nameOf(item.href)}{many
                ? ` (${viewer.index + 1}/${viewer.items.length})`
                : ''}
            </p>
            <Button
              variant="secondary"
              size="icon"
              class="absolute top-3 right-3 z-10 rounded-full"
              aria-label="Close preview"
              onclick={() => viewer.close()}><X /></Button
            >
            {#if many}
              <Button
                variant="secondary"
                size="icon"
                class="absolute top-1/2 left-3 z-10 -translate-y-1/2 rounded-full"
                aria-label="Previous image"
                onclick={() => viewer.step(-1)}><Left /></Button
              >
              <Button
                variant="secondary"
                size="icon"
                class="absolute top-1/2 right-3 z-10 -translate-y-1/2 rounded-full"
                aria-label="Next image"
                onclick={() => viewer.step(1)}><Right /></Button
              >
            {/if}
          </div>
        {/if}
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
