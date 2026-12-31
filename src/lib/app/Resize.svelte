<script lang="ts">
  let {
    width = $bindable(),
    min,
    max,
    side,
    label,
    done
  }: {
    width: number
    min: number
    max: number
    side: 'left' | 'right'
    label: string
    done?: () => void
  } = $props()
  let dragging = $state(false)
  const clamp = (value: number) => Math.min(max, Math.max(min, value))
  function start(event: PointerEvent) {
    const from = event.clientX
    const initial = width
    dragging = true
    const move = (e: PointerEvent) =>
      (width = clamp(initial + (e.clientX - from) * (side === 'right' ? 1 : -1)))
    const end = () => {
      dragging = false
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      done?.()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    event.preventDefault()
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  role="separator"
  aria-label={label}
  aria-orientation="vertical"
  aria-valuenow={width}
  aria-valuemin={min}
  aria-valuemax={max}
  tabindex="0"
  class={[
    'absolute inset-y-0 z-20 w-2 cursor-col-resize outline-none after:absolute after:inset-y-0 after:left-1/2 after:w-px after:transition-colors hover:after:bg-input focus-visible:after:bg-ring',
    side === 'right' ? '-right-1' : '-left-1',
    dragging && 'after:bg-ring!'
  ]}
  onpointerdown={start}
  onkeydown={(e) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key]
    if (!step) return
    width = clamp(width + step * (side === 'right' ? 1 : -1))
    done?.()
  }}
></div>
{#if dragging}<div class="fixed inset-0 z-50 cursor-col-resize"></div>{/if}
