<script lang="ts">
  import { onMount } from 'svelte'
  import Folder from '@lucide/svelte/icons/folder'
  import File from '@lucide/svelte/icons/file'
  import Up from '@lucide/svelte/icons/arrow-up'
  import Drive from '@lucide/svelte/icons/hard-drive'
  import Home from '@lucide/svelte/icons/house'
  import { Button, Dialog, Input, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app, type Interaction } from '../app.svelte'
  import { basename } from '../format'

  type Entry = { name: string; path: string; directory: boolean }
  type Listing = { path: string; parent: string | null; roots: string[]; entries: Entry[] }
  let { request }: { request: Interaction } = $props()
  let listing = $state<Listing>()
  let typed = $state('')
  let filter = $state('')
  // svelte-ignore state_referenced_locally
  let name = $state(request.name ?? '')
  let picked = $state('')
  let error = $state('')
  let loading = $state(true)
  const key = 'hwork.lastFolder'
  const entries = $derived(
    (listing?.entries ?? []).filter(
      (e) =>
        e.name.toLowerCase().includes(filter.toLowerCase()) &&
        (filter.startsWith('.') || !/^[.$]/.test(e.name)) &&
        (e.directory ||
          (request.kind !== 'folder' &&
            (!request.extensions?.length ||
              request.extensions.some((x) => e.name.toLowerCase().endsWith('.' + x)))))
    )
  )
  const separator = $derived(listing?.path.includes('\\') ? '\\' : '/')
  const result = $derived(
    request.kind === 'folder'
      ? picked || listing?.path || ''
      : request.kind === 'save'
        ? listing && name.trim()
          ? listing.path.replace(/[\\/]$/, '') + separator + name.trim()
          : ''
        : picked
  )
  async function go(path?: string) {
    loading = true
    error = ''
    try {
      listing = await call<Listing>('ui', 'browse', { path })
      typed = listing.path
      filter = ''
      picked = ''
    } catch (e) {
      error = (e as Error).message
    }
    loading = false
  }
  onMount(async () => {
    let last: string | undefined
    try {
      last = localStorage.getItem(key) ?? undefined
    } catch {
      last = undefined
    }
    await go(last)
    if (!listing) await go()
  })
  function choose() {
    if (!result) return
    try {
      if (listing)
        localStorage.setItem(
          key,
          request.kind === 'folder' && !picked ? (listing.parent ?? listing.path) : listing.path
        )
    } catch {
      /* Private windows have no storage. */
    }
    void app.answer(request.id, result)
  }
</script>

<Dialog
  title={request.title ?? (request.kind === 'folder' ? 'Open a folder' : 'Choose a file')}
  close={() => app.answer(request.id, null)}
  class="h-[min(560px,86dvh)] w-[min(680px,calc(100vw-32px))]"
>
  <div class="flex h-full flex-col gap-3">
    <form
      class="flex gap-2"
      onsubmit={(e) => {
        e.preventDefault()
        void go(typed)
      }}
    >
      <Button
        variant="secondary"
        size="icon"
        aria-label="Parent folder"
        disabled={!listing?.parent}
        onclick={() => go(listing!.parent!)}><Up /></Button
      >
      <Input class="font-mono text-xs" aria-label="Path" bind:value={typed} spellcheck="false" />
      <Input class="w-40 shrink-0" placeholder="Filter" aria-label="Filter" bind:value={filter} />
      <button type="submit" class="sr-only" tabindex="-1">Go to path</button>
    </form>
    <div class="flex min-h-0 grow gap-3">
      <nav class="flex w-32 shrink-0 flex-col gap-0.5 overflow-y-auto" aria-label="Places">
        {#each listing?.roots ?? [] as root, i (root)}
          <button
            class="flex h-7 items-center gap-2 rounded-md px-2 text-left text-sm text-secondary-foreground hover:bg-accent"
            onclick={() => go(root)}
            >{#if i === 0}<Home class="size-4 text-muted-foreground" />Home{:else}<Drive
                class="size-4 text-muted-foreground"
              />{root}{/if}</button
          >
        {/each}
      </nav>
      <div class="min-w-0 grow overflow-y-auto rounded-lg bg-well p-1" aria-busy={loading}>
        {#if error}<p in:fade class="p-3 text-sm text-destructive">{error}</p>
        {:else if loading && !listing}<div in:fade class="grid h-full place-items-center">
            <Spinner />
          </div>
        {:else}
          {#each entries.slice(0, 500) as entry (entry.path)}
            <button
              class={[
                'flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-sm',
                picked === entry.path ? 'bg-selected' : 'hover:bg-accent'
              ]}
              onclick={() => {
                if (entry.directory && request.kind !== 'folder') return void go(entry.path)
                picked = entry.path
                if (request.kind === 'save') name = entry.name
              }}
              ondblclick={() => (entry.directory ? go(entry.path) : choose())}
              >{#if entry.directory}<Folder class="size-4 text-muted-foreground" />{:else}<File
                  class="size-4 text-faint"
                />{/if}<span class="truncate">{entry.name}</span></button
            >
          {:else}<p class="p-3 text-sm text-muted-foreground">
              {filter
                ? 'Nothing matches.'
                : request.kind === 'folder'
                  ? 'No folders inside. You can open this one.'
                  : 'This folder is empty.'}
            </p>{/each}
        {/if}
      </div>
    </div>
    {#if request.kind === 'save'}<Input aria-label="File name" bind:value={name} />{/if}
  </div>
  {#snippet footer()}
    <span
      class="mr-auto min-w-0 self-center truncate font-mono text-xs text-muted-foreground"
      title={result}>{result}</span
    >
    <Button variant="ghost" onclick={() => app.answer(request.id, null)}>Cancel</Button>
    <Button disabled={!result} onclick={choose}
      >{request.kind === 'save'
        ? 'Save'
        : request.kind === 'folder'
          ? 'Open ' + (basename(result) || 'folder')
          : 'Choose'}</Button
    >
  {/snippet}
</Dialog>
