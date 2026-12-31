<script lang="ts">
  import { Select } from 'bits-ui'
  import Check from '@lucide/svelte/icons/check'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import { cn } from './utils'
  type Value = string | number | boolean
  type Option = { icon?: string; value: Value; label: string; disabled?: boolean; title?: string }
  let {
    options,
    value = $bindable(),
    onChange,
    disabled,
    required,
    id,
    title,
    class: classes,
    'aria-label': label
  }: {
    options: Option[]
    value?: Value
    onChange?: (v: Value) => void
    disabled?: boolean
    required?: boolean
    id?: string
    title?: string
    class?: string
    'aria-label'?: string
  } = $props()
  const items = $derived(options.map((o) => ({ ...o, key: JSON.stringify(o.value) })))
  const current = $derived(items.find((i) => i.value === value))
  function choose(key: string) {
    const item = items.find((i) => i.key === key)
    if (!item || item.disabled) return
    value = item.value
    onChange?.(value)
  }
</script>

<Select.Root
  type="single"
  value={current?.key ?? ''}
  onValueChange={choose}
  {disabled}
  {required}
  allowDeselect={false}
>
  <Select.Trigger
    {id}
    aria-label={label}
    title={title ?? current?.title}
    class={cn(
      'inline-flex h-8 min-w-0 items-center gap-2 rounded-md bg-muted px-2.5 text-left text-sm shadow-[inset_0_0_0_1px_var(--input)] outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 [&_img]:size-4',
      classes
    )}
    data-slot="select-trigger"
    >{#if current?.icon}<img src={current.icon} alt="" />{/if}<span class="min-w-0 grow truncate"
      >{current?.label ?? 'Select…'}</span
    ><Chevron class="size-3.5 text-faint" /></Select.Trigger
  >
  <Select.Portal>
    <Select.Content
      class="surface-float z-50 min-w-44 rounded-lg p-1 text-sm outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97 duration-(--base) ease-(--ease) data-[state=closed]:duration-(--quick) fill-mode-forwards origin-(--bits-floating-transform-origin) max-h-[min(360px,var(--bits-select-content-available-height))] min-w-(--bits-select-anchor-width)"
      sideOffset={5}
      collisionPadding={10}
      data-slot="select-content"
    >
      <Select.Viewport class="overflow-y-auto">
        {#each items as item (item.key)}
          <Select.Item
            class="relative flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-sm text-secondary-foreground outline-none select-none data-highlighted:bg-accent data-highlighted:text-foreground data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg:not([class*=size-])]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground [&_img]:size-4"
            value={item.key}
            label={item.label}
            disabled={item.disabled}
            title={item.title}
          >
            {#if item.icon}<img src={item.icon} alt="" />{/if}<span>{item.label}</span
            >{#if item === current}<Check class="ml-auto" />{/if}
          </Select.Item>
        {/each}
      </Select.Viewport>
    </Select.Content>
  </Select.Portal>
</Select.Root>
