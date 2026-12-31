<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements'
  import Eye from '@lucide/svelte/icons/eye'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import { Button, Input } from '$lib/ui'

  /** A password on its way to the runtime. Nothing saved is ever loaded into it. */
  let {
    value = $bindable(''),
    ...rest
  }: Omit<HTMLInputAttributes, 'type' | 'value' | 'class' | 'files' | 'checked'> & {
    value?: string
  } = $props()
  let shown = $state(false)
</script>

<div class="relative">
  <Input
    {...rest}
    type={shown ? 'text' : 'password'}
    bind:value
    class="pr-9 [&::-ms-reveal]:hidden"
    maxlength={16384}
    autocomplete="new-password"
    autocapitalize="off"
    spellcheck={false}
  />
  <Button
    type="button"
    variant="ghost"
    size="icon-xs"
    class="absolute top-1 right-1"
    aria-label={shown ? 'Hide what you typed' : 'Show what you typed'}
    aria-pressed={shown}
    onclick={() => (shown = !shown)}
    >{#if shown}<EyeOff />{:else}<Eye />{/if}</Button
  >
</div>
