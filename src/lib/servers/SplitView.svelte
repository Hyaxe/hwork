<script lang="ts">
  import { fade } from '$lib/ui/motion'
  import Self from './SplitView.svelte'
  import TerminalPane from './TerminalPane.svelte'
  import { isSplit, servers } from './state.svelte'
  import type { Layout } from './types'

  let { layout, alone = false }: { layout: Layout; alone?: boolean } = $props()
  let box = $state<HTMLElement>()
  let dragging = $state(false)

  function drag(event: PointerEvent) {
    if (!isSplit(layout) || !box) return
    const split = layout
    const area = box.getBoundingClientRect()
    event.preventDefault()
    dragging = true
    const move = (e: PointerEvent) => {
      const at =
        split.direction === 'right'
          ? (e.clientX - area.left) / area.width
          : (e.clientY - area.top) / area.height
      split.ratio = Math.min(0.85, Math.max(0.15, at))
    }
    const end = () => {
      dragging = false
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', end)
      servers.remember()
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', end)
  }
  function nudge(event: KeyboardEvent) {
    if (!isSplit(layout)) return
    const step = { ArrowLeft: -0.04, ArrowUp: -0.04, ArrowRight: 0.04, ArrowDown: 0.04 }[event.key]
    if (!step) return
    event.preventDefault()
    layout.ratio = Math.min(0.85, Math.max(0.15, layout.ratio + step))
    servers.remember()
  }
</script>

{#if isSplit(layout)}
  {@const across = layout.direction === 'right'}
  <div in:fade bind:this={box} class={['flex h-full min-h-0 min-w-0', !across && 'flex-col']}>
    <div class="min-h-0 min-w-0 shrink-0 grow-0" style:flex-basis="calc({layout.ratio * 100}% - 0.5px)">
      <Self layout={layout.first} />
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      role="separator"
      aria-label="Resize split"
      aria-orientation={across ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(layout.ratio * 100)}
      tabindex="0"
      class={[
        'relative z-10 shrink-0 bg-border outline-none transition-colors before:absolute hover:bg-input focus-visible:bg-ring',
        across
          ? 'w-px cursor-col-resize before:inset-y-0 before:-inset-x-1'
          : 'h-px cursor-row-resize before:inset-x-0 before:-inset-y-1',
        dragging && 'bg-ring!'
      ]}
      onpointerdown={drag}
      onkeydown={nudge}
    ></div>
    <div class="min-h-0 min-w-0 grow basis-0"><Self layout={layout.second} /></div>
  </div>
  {#if dragging}<div
      transition:fade
      class={['fixed inset-0 z-50', across ? 'cursor-col-resize' : 'cursor-row-resize']}
    ></div>{/if}
{:else}
  {@const shell = servers.shells.get(layout.shell)}
  {#if shell}<TerminalPane {shell} {alone} />{/if}
{/if}
