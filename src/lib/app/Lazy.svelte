<script lang="ts">
  import type { Component } from 'svelte'
  import { fade } from '$lib/ui/motion'
  import { Button, Empty, Spinner } from '$lib/ui'

  let {
    load,
    quiet = false,
    ...rest
  }: {
    load: () => Promise<{ default: Component<any> }>
    quiet?: boolean
    [key: string]: unknown
  } = $props()
  // svelte-ignore state_referenced_locally
  let screen = $state(load())
</script>

<!-- Editors and terminals are heavy, so each screen loads on first visit. -->
{#await screen}
  <div in:fade={{ delay: 150 }} class="grid grow place-items-center" aria-busy="true">
    {#if !quiet}<Spinner />{/if}
  </div>
{:then module}
  <module.default {...rest} />
{:catch error}
  <Empty title="This screen could not load" text={error.message}
    ><Button size="sm" onclick={() => (screen = load())}>Try again</Button></Empty
  >
{/await}
