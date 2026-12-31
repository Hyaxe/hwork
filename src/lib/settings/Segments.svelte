<script lang="ts" generics="T extends string | number">
  import { glide } from '$lib/ui/motion'
  let {
    label,
    options,
    value,
    choose,
    disabled = false
  }: {
    label: string
    options: { value: T; label: string }[]
    value: T
    choose: (value: T) => void
    disabled?: boolean
  } = $props()

  function move(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const at = options.findIndex((o) => o.value === value)
    const next = (at + step + options.length) % options.length
    choose(options[next].value)
    const buttons = (event.currentTarget as HTMLElement).querySelectorAll('button')
    buttons[next].focus()
  }
</script>

<div
  role="radiogroup"
  tabindex="-1"
  aria-label={label}
  class="flex h-8 items-center gap-0.5 rounded-md bg-muted p-0.5"
  onkeydown={move}
  {@attach glide('[aria-checked=true]')}
>
  {#each options as option (option.value)}
    <button
      role="radio"
      aria-checked={option.value === value}
      tabindex={option.value === value ? 0 : -1}
      {disabled}
      class={[
        'h-7 rounded-[5px] px-2.5 text-sm transition-colors',
        option.value === value ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
      ]}
      onclick={() => choose(option.value)}>{option.label}</button
    >
  {/each}
</div>
