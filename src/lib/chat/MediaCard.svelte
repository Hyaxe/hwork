<script lang="ts">
  import Alert from '@lucide/svelte/icons/triangle-alert'
  import Copy from '@lucide/svelte/icons/copy'
  import External from '@lucide/svelte/icons/external-link'
  import File from '@lucide/svelte/icons/file'
  import Maximize from '@lucide/svelte/icons/maximize-2'
  import Retry from '@lucide/svelte/icons/rotate-ccw'
  import Volume from '@lucide/svelte/icons/volume-2'
  import { untrack } from 'svelte'
  import { Button, ContextMenu } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { files } from '$lib/files/state.svelte'
  import { useChat } from './context'
  import { nameOf, sourceOf } from './media'
  import { urlOf } from './viewer.svelte'

  let {
    href,
    alt = '',
    base = '',
    onopen
  }: {
    href: string
    alt?: string
    /** Folder that relative paths start from, inside the project. */
    base?: string
    onopen: () => void
  } = $props()

  const chat = useChat()
  let stamp = $state(Date.now().toString(36))
  const source = $derived(sourceOf(href, base))
  const url = $derived(urlOf(href, base, stamp, chat.thread?.id))
  const name = $derived(alt.trim() || nameOf(href))
  const path = $derived(source && 'path' in source ? source.path : '')
  /** The path inside the project, when the Files panel can open it. */
  const inside = $derived.by(() => {
    const text = path.replaceAll('\\', '/')
    if (!text || !/^(?:[a-z]:|[/~]|file:)/i.test(text)) return text.replace(/^\.\//, '')
    const root = (chat.thread?.folder ?? '').replaceAll('\\', '/') + '/'
    return root.length > 1 && text.toLowerCase().startsWith(root.toLowerCase())
      ? text.slice(root.length)
      : ''
  })
  let status = $state<'loading' | 'ready' | 'failed'>('loading')
  $effect(() => {
    void url
    untrack(() => (status = 'loading'))
  })
  function retry() {
    stamp = Date.now().toString(36)
  }
  async function copy(value: string) {
    await navigator.clipboard.writeText(value)
    app.toast('Copied')
  }
</script>

{#if !source || status === 'failed'}
  <span
    in:fade
    role="alert"
    data-media="failed"
    class="inline-flex min-h-8 max-w-full items-center gap-2 rounded-md border bg-muted py-1 pr-1.5 pl-2.5 text-xs text-muted-foreground"
    title={path || href}
  >
    <Alert class="size-3.5 shrink-0" />
    <span class="min-w-0 truncate"
      >{source?.type === 'video' ? 'Video' : source?.type === 'audio' ? 'Audio' : 'Image'} unavailable · {name}</span
    >
    {#if source}<Button size="icon-xs" variant="ghost" aria-label="Try again" onclick={retry}
        ><Retry /></Button
      >{/if}
  </span>
{:else}
  <ContextMenu.Root>
    <ContextMenu.Trigger class="max-w-[min(100%,30rem)]">
      {#if source.type === 'image'}
        <button
          class={[
            'relative block max-w-full overflow-hidden rounded-lg border outline-none focus-visible:ring-2 focus-visible:ring-ring',
            status === 'loading' ? 'aspect-video w-[30rem] bg-muted' : 'cursor-zoom-in'
          ]}
          aria-label="Preview {name}"
          aria-busy={status === 'loading'}
          data-media={status}
          onclick={onopen}
        >
          <img
            src={url}
            {alt}
            loading="lazy"
            decoding="async"
            draggable="false"
            referrerpolicy="no-referrer"
            class={[
              'transition-opacity duration-(--base)',
              status === 'loading'
                ? 'absolute inset-0 size-full opacity-0'
                : 'h-auto max-h-[30rem] w-auto max-w-full object-contain'
            ]}
            onload={() => (status = 'ready')}
            onerror={() => (status = 'failed')}
          />
        </button>
      {:else if source.type === 'video'}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          src={url}
          controls
          preload="metadata"
          aria-label={name}
          data-media={status}
          class="max-h-[30rem] w-[30rem] max-w-full rounded-lg border bg-black"
          onloadedmetadata={() => (status = 'ready')}
          onerror={() => (status = 'failed')}
        ></video>
      {:else}
        <span
          class="flex max-w-full items-center gap-2.5 rounded-lg border bg-well py-2 pr-2 pl-3 text-sm"
          data-media={status}
        >
          <Volume class="size-4 shrink-0 text-faint" />
          <span class="min-w-0 truncate">{name}</span>
          <audio
            src={url}
            controls
            preload="metadata"
            aria-label={name}
            class="h-8 w-64 shrink-0"
            onloadedmetadata={() => (status = 'ready')}
            onerror={() => (status = 'failed')}
          ></audio>
        </span>
      {/if}
    </ContextMenu.Trigger>
    <ContextMenu.Content>
      {#if source.type === 'image'}<ContextMenu.Item onSelect={onopen}
          ><Maximize />Open preview</ContextMenu.Item
        >{/if}
      {#if inside && source.type === 'image' && /\.svg$/i.test(inside)}<ContextMenu.Item
          onSelect={() => {
            app.panelTab = 'files'
            files.open(inside)
          }}><File />Open in Files</ContextMenu.Item
        >{/if}
      {#if path}
        <ContextMenu.Item onSelect={() => copy(path)}><Copy />Copy path</ContextMenu.Item>
      {:else if /^https?:/i.test(href)}
        <ContextMenu.Item onSelect={() => window.open(href, '_blank', 'noopener,noreferrer')}
          ><External />Open in browser</ContextMenu.Item
        >
        <ContextMenu.Item onSelect={() => copy(href)}><Copy />Copy link</ContextMenu.Item>
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
{/if}
