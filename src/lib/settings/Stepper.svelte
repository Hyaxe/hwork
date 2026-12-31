<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus'
  import Plus from '@lucide/svelte/icons/plus'
  import { Button } from '$lib/ui'
  let {
    label,
    value,
    range,
    change
  }: {
    label: string
    value: number
    range: { min: number; max: number; step: number }
    change: (value: number) => void
  } = $props()
  const set = (next: number) => change(Math.min(range.max, Math.max(range.min, next)))
  function key(event: KeyboardEvent) {
    const next = {
      ArrowUp: value + range.step,
      ArrowRight: value + range.step,
      ArrowDown: value - range.step,
      ArrowLeft: value - range.step,
      Home: range.min,
      End: range.max
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    set(next)
  }
</script>

<div class="flex h-8 items-center rounded-md bg-muted p-0.5">
  <Button
    variant="ghost"
    size="icon-sm"
    tabindex={-1}
    aria-label="Decrease {label.toLowerCase()}"
    disabled={value <= range.min}
    onclick={() => set(value - range.step)}><Minus /></Button
  >
  <div
    role="spinbutton"
    tabindex="0"
    aria-label={label}
    aria-valuenow={value}
    aria-valuemin={range.min}
    aria-valuemax={range.max}
    aria-valuetext="{value} pixels"
    class="w-16 rounded-sm text-center text-sm tabular"
    onkeydown={key}
  >
    {value} <span class="text-faint">px</span>
  </div>
  <Button
    variant="ghost"
    size="icon-sm"
    tabindex={-1}
    aria-label="Increase {label.toLowerCase()}"
    disabled={value >= range.max}
    onclick={() => set(value + range.step)}><Plus /></Button
  >
</div>
