<script lang="ts">
  import { Dialog } from 'bits-ui'
  import Copy from '@lucide/svelte/icons/copy'
  import Left from '@lucide/svelte/icons/chevron-left'
  import Right from '@lucide/svelte/icons/chevron-right'
  import Minus from '@lucide/svelte/icons/minus'
  import Plus from '@lucide/svelte/icons/plus'
  import X from '@lucide/svelte/icons/x'
  import { app } from '$lib/app/app.svelte'
  import { Button, Spinner, Tip } from '$lib/ui'
  import { fade, pop } from '$lib/ui/motion'
  import { nameOf } from './media'
  import { viewer } from './viewer.svelte'

  const item = $derived(viewer.current)
  const many = $derived(viewer.items.length > 1)
  let status = $state<'loading' | 'ready' | 'failed'>('loading')
  let stage = $state<HTMLElement>()
  let picture = $state<HTMLImageElement>()
  /** Size of the file, and the width it has on screen before zooming. */
  let natural = $state({ width: 0, height: 0 })
  let fitted = $state(0)
  /** 1 fits the window. The interface shows the share of the real size instead. */
  let scale = $state(1)
  let x = $state(0)
  let y = $state(0)
  let drag = $state.raw<{ x: number; y: number } | null>(null)
  let moved = false
  const actual = $derived(fitted && natural.width ? natural.width / fitted : 1)
  const most = $derived(Math.max(8, actual * 2))

  $effect(() => {
    void item
    status = 'loading'
    natural = { width: 0, height: 0 }
    fit()
  })
  function fit() {
    scale = 1
    x = y = 0
    drag = null
  }
  /** Moves the picture without losing it past the edges. */
  function place(nextX: number, nextY: number) {
    if (!stage || !picture) return
    const limit = (size: number, room: number) => Math.max(0, (size * scale - room) / 2)
    const w = limit(picture.offsetWidth, stage.clientWidth)
    const h = limit(picture.offsetHeight, stage.clientHeight)
    x = Math.min(w, Math.max(-w, nextX))
    y = Math.min(h, Math.max(-h, nextY))
  }
  /** Keeps the point under the pointer where it is. Distances are from the centre of the stage. */
  function zoom(next: number, event?: MouseEvent) {
    if (status !== 'ready' || !stage) return
    next = Math.min(most, Math.max(1, next))
    if (next === 1) return fit()
    const box = stage.getBoundingClientRect()
    const px = event ? event.clientX - box.left - box.width / 2 : 0
    const py = event ? event.clientY - box.top - box.height / 2 : 0
    const ratio = next / scale
    scale = next
    place(px - (px - x) * ratio, py - (py - y) * ratio)
  }
  /** Between the whole picture and its real size, or a closer look when it already has it. */
  function toggle(event?: MouseEvent) {
    zoom(scale > 1 ? 1 : actual > 1.05 ? actual : 2, event)
  }
  async function copy() {
    if (!picture) return
    const canvas = document.createElement('canvas')
    canvas.width = natural.width
    canvas.height = natural.height
    try {
      canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
      const png = new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('No image'))), 'image/png')
      )
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      app.toast('Image copied')
    } catch {
      app.toast('This image could not be copied.', 'error')
    }
  }
  function keydown(event: KeyboardEvent) {
    const run = {
      // An open tooltip would keep this key from the dialog.
      Escape: () => viewer.close(),
      ArrowLeft: () => many && viewer.step(-1),
      ArrowRight: () => many && viewer.step(1),
      '+': () => zoom(scale * 1.4),
      '=': () => zoom(scale * 1.4),
      '-': () => zoom(scale / 1.4),
      '0': fit,
      '1': () => zoom(actual)
    }[event.key]
    if (!run || event.ctrlKey || event.altKey || event.metaKey) return
    event.preventDefault()
    event.stopPropagation()
    run()
  }
</script>

<svelte:window onresize={() => place(x, y)} />

{#snippet action(
  text: string,
  keys: string | undefined,
  Icon: typeof X,
  run: () => void,
  disabled: boolean = false
)}
  <Tip {text} {keys}>
    {#snippet children({ props })}
      <Button {...props} variant="ghost" size="icon-sm" aria-label={text} {disabled} onclick={run}
        ><Icon /></Button
      >
    {/snippet}
  </Tip>
{/snippet}

<Dialog.Root open={!!item} onOpenChange={(open) => !open && viewer.close()}>
  <Dialog.Portal>
    <Dialog.Overlay forceMount>
      {#snippet child({ props, open })}{#if open}<div
            {...props}
            transition:fade
            class="fixed inset-0 z-50 bg-black/90 backdrop-blur-md"
          ></div>{/if}{/snippet}
    </Dialog.Overlay>
    <Dialog.Content
      forceMount
      onkeydown={keydown}
      onOpenAutoFocus={(event) => {
        // On the first button it would open its tooltip.
        event.preventDefault()
        stage?.closest<HTMLElement>('[data-viewer]')?.focus()
      }}
    >
      {#snippet child({ props, open })}
        {#if open && item}
          <div
            {...props}
            transition:fade
            data-viewer
            class="fixed inset-0 z-50 flex flex-col overflow-hidden outline-none"
          >
            <Dialog.Title class="sr-only">Image preview</Dialog.Title>
            <!-- Lies over the title bar. Close stays on the left, away from the button that closes hwork. -->
            <header
              class="drag window-controls flex h-10 shrink-0 items-center gap-2 pl-2 text-xs select-none"
            >
              <span class="no-drag flex"
                >{@render action('Close preview', 'Esc', X, () => viewer.close())}</span
              >
              <p class="flex min-w-0 grow items-baseline gap-2.5" aria-live="polite">
                <span class="truncate text-foreground">{item.alt.trim() || nameOf(item.href)}</span>
                <span class="shrink-0 text-muted-foreground tabular">
                  {#if many}{viewer.index + 1} of {viewer.items.length}{/if}
                  {#if many && natural.width}·{/if}
                  {#if natural.width}{natural.width} × {natural.height}{/if}
                </span>
              </p>
              <div class="no-drag flex shrink-0 items-center gap-0.5">
                {@render action(
                  'Zoom out',
                  '-',
                  Minus,
                  () => zoom(scale / 1.4),
                  status !== 'ready' || scale === 1
                )}
                <Tip
                  text={scale > 1 ? 'Fit to window' : 'Zoom in to real size'}
                  keys={scale > 1 ? '0' : '1'}
                >
                  {#snippet children({ props })}
                    <Button
                      {...props}
                      variant="ghost"
                      size="sm"
                      class="w-14 px-0 tabular"
                      disabled={status !== 'ready'}
                      onclick={() => toggle()}>{Math.round((scale / actual) * 100)}%</Button
                    >
                  {/snippet}
                </Tip>
                {@render action(
                  'Zoom in',
                  '+',
                  Plus,
                  () => zoom(scale * 1.4),
                  status !== 'ready' || scale >= most
                )}
                <span class="mx-1.5 h-4 w-px bg-border"></span>
                {@render action('Copy image', undefined, Copy, copy, status !== 'ready')}
              </div>
            </header>
            <div class="relative min-h-0 grow">
              <div
                bind:this={stage}
                role="presentation"
                class={[
                  'absolute inset-0 grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden py-4',
                  many ? 'px-16' : 'px-4'
                ]}
                onclick={(event) => event.target === event.currentTarget && viewer.close()}
                onwheel={(event) => {
                  event.preventDefault()
                  zoom(scale * (event.deltaY < 0 ? 1.2 : 1 / 1.2), event)
                }}
              >
                {#key item}
                  {#if status === 'failed'}
                    <p in:fade role="alert" class="text-sm text-muted-foreground">
                      Image unavailable. The file may have been moved or deleted.
                    </p>
                  {:else}
                    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                    <img
                      in:pop
                      bind:this={picture}
                      bind:offsetWidth={fitted}
                      src={item.url}
                      alt={item.alt}
                      draggable="false"
                      referrerpolicy="no-referrer"
                      class={[
                        'max-h-full max-w-full touch-none object-contain select-none',
                        scale === 1 && 'rounded-lg',
                        status === 'loading' && 'opacity-0',
                        !drag &&
                          'transition-[translate,scale,opacity] duration-(--quick) ease-(--ease)',
                        scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
                      ]}
                      style:translate="{x}px {y}px"
                      style:scale
                      onload={(event) => {
                        const { naturalWidth, naturalHeight } = event.currentTarget as HTMLImageElement
                        natural = { width: naturalWidth, height: naturalHeight }
                        status = 'ready'
                      }}
                      onerror={() => (status = 'failed')}
                      onpointerdown={(event) => {
                        if (event.button) return
                        moved = false
                        drag = { x: event.clientX - x, y: event.clientY - y }
                        event.currentTarget.setPointerCapture(event.pointerId)
                      }}
                      onpointermove={(event) => {
                        if (!drag || scale === 1) return
                        const next = { x: event.clientX - drag.x, y: event.clientY - drag.y }
                        if (Math.hypot(next.x - x, next.y - y) > 2) moved = true
                        place(next.x, next.y)
                      }}
                      onpointerup={() => (drag = null)}
                      onpointercancel={() => (drag = null)}
                      onclick={(event) => !moved && toggle(event)}
                    />
                  {/if}
                {/key}
              </div>
              {#if status === 'loading'}
                <div
                  in:fade={{ delay: 200 }}
                  class="pointer-events-none absolute inset-0 grid place-items-center"
                >
                  <Spinner class="size-5" />
                </div>
              {/if}
              {#if many}
                <Button
                  variant="secondary"
                  size="icon"
                  class="absolute top-1/2 left-3 -translate-y-1/2 rounded-full"
                  aria-label="Previous image"
                  onclick={() => viewer.step(-1)}><Left /></Button
                >
                <Button
                  variant="secondary"
                  size="icon"
                  class="absolute top-1/2 right-3 -translate-y-1/2 rounded-full"
                  aria-label="Next image"
                  onclick={() => viewer.step(1)}><Right /></Button
                >
              {/if}
            </div>
            {#if many}
              <div
                class="flex shrink-0 overflow-x-auto px-3 pt-1 pb-3"
                aria-label="Images"
                role="group"
              >
                <div class="mx-auto flex gap-1.5 p-1">
                  {#each viewer.items as entry, i (i)}
                    <button
                      class={[
                        'h-12 w-16 shrink-0 overflow-hidden rounded-md bg-muted outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-ring',
                        i === viewer.index
                          ? 'shadow-[0_0_0_2px_var(--foreground)]'
                          : 'opacity-50 hover:opacity-100'
                      ]}
                      aria-label="Show {entry.alt.trim() || nameOf(entry.href)}"
                      aria-current={i === viewer.index}
                      {@attach (node) => {
                        if (i === viewer.index)
                          node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                      }}
                      onclick={() => (viewer.index = i)}
                      ><img
                        src={entry.url}
                        alt=""
                        draggable="false"
                        referrerpolicy="no-referrer"
                        class="size-full object-cover"
                      /></button
                    >
                  {/each}
                </div>
              </div>
            {/if}
          </div>
        {/if}
      {/snippet}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>
