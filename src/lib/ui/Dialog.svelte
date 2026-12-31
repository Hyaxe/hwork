<script lang="ts">
  import { Dialog as Primitive } from 'bits-ui'
  import X from '@lucide/svelte/icons/x'
  import type { Snippet } from 'svelte'
  import { cn } from './utils'
  import { Button } from './button'
  import { farewell } from './motion'
  let {
    open = $bindable(true),
    title,
    description,
    close,
    children,
    footer,
    class: className,
    bare = false
  }: {
    open?: boolean
    title: string
    description?: string
    close?: () => void
    children: Snippet
    footer?: Snippet
    class?: string
    bare?: boolean
  } = $props()
  let content = $state<HTMLElement | null>(null)
  let overlay = $state<HTMLElement | null>(null)

  /** Most dialogs live in an {#if} that removes them at once, so the exit plays on what is left. */
  function leave(node: HTMLElement | null) {
    if (!node) return
    let played = false
    const end = (event: AnimationEvent) => {
      if (event.target === node && node.dataset.state === 'closed') played = true
    }
    node.addEventListener('animationend', end, true)
    return () => {
      node.removeEventListener('animationend', end, true)
      queueMicrotask(() => !played && farewell(node))
    }
  }
  $effect(() => leave(overlay))
  $effect(() => leave(content))
</script>

<Primitive.Root bind:open onOpenChange={(value) => !value && close?.()}>
  <Primitive.Portal>
    <Primitive.Overlay
      bind:ref={overlay}
      class="fixed inset-0 z-40 bg-black/55 duration-(--base) ease-(--ease) fill-mode-forwards data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0"
    />
    <Primitive.Content
      bind:ref={content}
      onOpenAutoFocus={(event) => {
        // The first control is Close, which is rarely wanted. A screen can mark one with data-autofocus,
        // otherwise a confirmation starts on its first answer, the harmless one.
        const target =
          content?.querySelector<HTMLElement>('[data-autofocus]') ??
          (content?.querySelector('input, textarea, [data-slot=select-trigger]')
            ? null
            : content?.querySelector<HTMLElement>('footer button:not(:disabled)'))
        if (!target) return
        event.preventDefault()
        target.focus()
      }}
      class={cn(
        'surface-float fixed top-1/2 left-1/2 z-50 flex max-h-[min(86dvh,860px)] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl outline-none duration-(--base) ease-(--ease) fill-mode-forwards data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96 data-[state=open]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97 data-[state=closed]:slide-out-to-bottom-1',
        className
      )}
    >
      {#if bare}
        <Primitive.Title class="sr-only">{title}</Primitive.Title>
        {@render children()}
      {:else}
        <header class="flex items-start gap-4 px-5 pt-4 pb-3">
          <div class="min-w-0 grow">
            <Primitive.Title class="text-base font-semibold tracking-tight">{title}</Primitive.Title>
            {#if description}<Primitive.Description class="mt-0.5 text-sm text-muted-foreground"
                >{description}</Primitive.Description
              >{/if}
          </div>
          <Primitive.Close>
            {#snippet child({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                class="-mr-1.5"
                aria-label="Close"><X /></Button
              >{/snippet}
          </Primitive.Close>
        </header>
        <div class="min-h-0 grow overflow-y-auto px-5 pb-5">{@render children()}</div>
        {#if footer}<footer class="flex justify-end gap-2 border-t px-5 py-3">
            {@render footer()}
          </footer>{/if}
      {/if}
    </Primitive.Content>
  </Primitive.Portal>
</Primitive.Root>
