<script lang="ts">
  import type { Snippet } from 'svelte'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import { ContextMenu } from '$lib/ui'
  import { fade } from '$lib/ui/motion'

  /** One line of the connection tree. The chevron opens it, the rest of the row acts on it. */
  let {
    depth,
    label,
    title,
    current = false,
    open,
    ontoggle,
    onclick,
    drag,
    icon,
    children,
    actions,
    menu
  }: {
    depth: number
    label: string
    title?: string
    current?: boolean
    open?: boolean
    ontoggle?: () => void
    onclick: () => void
    /** Text dropped into the editor. */
    drag?: string
    icon?: Snippet
    children: Snippet
    actions?: Snippet
    menu: Snippet
  } = $props()
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <div
        {...props}
        data-row={depth}
        role="button"
        tabindex="0"
        aria-label={label}
        aria-current={current ? 'true' : undefined}
        aria-expanded={open}
        {title}
        draggable={!!drag}
        ondragstart={(e) => drag && e.dataTransfer?.setData('text/plain', drag)}
        {@attach (node: HTMLElement) => {
          const expand = () => ontoggle?.()
          node.addEventListener('expand', expand)
          return () => node.removeEventListener('expand', expand)
        }}
        class={[
          'group relative flex w-full items-center gap-2 rounded-md pr-2 text-left text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
          'h-8',
          current ? 'bg-selected text-foreground' : 'text-secondary-foreground hover:bg-muted'
        ]}
        style:padding-left="{depth === 0 ? 8 : 10 + depth * 14}px"
        {onclick}
        onkeydown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault()
            const box = e.currentTarget.getBoundingClientRect()
            e.currentTarget.dispatchEvent(
              new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: box.left + 16,
                clientY: box.bottom
              })
            )
            return
          }
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          onclick()
        }}
      >
        {#if ontoggle}
          <button
            transition:fade
            tabindex="-1"
            aria-label={(open ? 'Collapse ' : 'Expand ') + label}
            class="-mx-1 grid size-5 shrink-0 place-items-center rounded-sm text-faint hover:bg-accent hover:text-foreground"
            onclick={(e) => {
              e.stopPropagation()
              ontoggle?.()
            }}><Chevron class={['size-3.5 transition-transform', open && 'rotate-90']} /></button
          >
        {/if}
        {@render icon?.()}
        {@render children()}
        {#if actions}
          <span
            transition:fade
            class="absolute right-1 flex rounded-sm opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
            >{@render actions()}</span
          >
        {/if}
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content class="max-w-72">{@render menu()}</ContextMenu.Content>
</ContextMenu.Root>
