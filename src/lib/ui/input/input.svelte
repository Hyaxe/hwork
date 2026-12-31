<script lang="ts">
  import type { HTMLInputAttributes, HTMLInputTypeAttribute } from 'svelte/elements'
  import { cn, type WithElementRef } from '$lib/ui/utils'

  type InputType = Exclude<HTMLInputTypeAttribute, 'file'>

  type Props = WithElementRef<
    Omit<HTMLInputAttributes, 'type'> &
      ({ type: 'file'; files?: FileList } | { type?: InputType; files?: undefined }),
    HTMLInputElement
  >

  let {
    ref = $bindable(),
    value = $bindable(),
    type,
    checked = $bindable(false),
    files = $bindable(),
    class: className,
    'data-slot': dataSlot = 'input',
    ...restProps
  }: Props = $props()
</script>

{#if type === 'file'}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(
      'h-8 w-full min-w-0 rounded-md bg-muted px-2.5 text-sm text-foreground shadow-[inset_0_0_0_1px_var(--input)] outline-none transition-[box-shadow,background-color] placeholder:text-faint hover:bg-accent focus-visible:bg-well focus-visible:shadow-[inset_0_0_0_1px_var(--ring),0_0_0_3px_color-mix(in_oklab,var(--ring)_22%,transparent)] disabled:opacity-50 aria-invalid:shadow-[inset_0_0_0_1px_var(--destructive)]',
      className
    )}
    type="file"
    bind:files
    bind:value
    {...restProps}
  />
{:else if type === 'checkbox'}
  <input
    bind:this={ref}
    data-slot="checkbox"
    class={cn(className)}
    type="checkbox"
    bind:checked
    {value}
    {...restProps}
  />
{:else}
  <input
    bind:this={ref}
    data-slot={dataSlot}
    class={cn(
      'h-8 w-full min-w-0 rounded-md bg-muted px-2.5 text-sm text-foreground shadow-[inset_0_0_0_1px_var(--input)] outline-none transition-[box-shadow,background-color] placeholder:text-faint hover:bg-accent focus-visible:bg-well focus-visible:shadow-[inset_0_0_0_1px_var(--ring),0_0_0_3px_color-mix(in_oklab,var(--ring)_22%,transparent)] disabled:opacity-50 aria-invalid:shadow-[inset_0_0_0_1px_var(--destructive)]',
      className
    )}
    {type}
    bind:value
    {...restProps}
  />
{/if}
