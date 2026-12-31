<script lang="ts">
  import { untrack } from 'svelte'
  import type { EditorView } from '@codemirror/view'
  import Download from '@lucide/svelte/icons/download'
  import Lock from '@lucide/svelte/icons/lock-keyhole'
  import Message from '@lucide/svelte/icons/message-square-plus'
  import Reload from '@lucide/svelte/icons/rotate-cw'
  import { app } from '$lib/app/app.svelte'
  import { attachToChat } from '$lib/chat/attach'
  import { Button, Empty, Spinner, Tip } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { basename, parent } from './address'
  import EnvTag from './EnvTag.svelte'
  import { openEditor } from './editor'
  import { servers } from './state.svelte'
  import type { FileTab } from './types'

  let { tab }: { tab: FileTab } = $props()
  const file = $derived(servers.document(tab))
  const server = $derived(servers.find(tab.server))
  let view: EditorView | undefined
  let selected = $state(false)
  /** Changes when the text came from the server, so the editor starts over. */
  let version = $state(0)

  $effect(() => {
    if (server?.connected && !file.loaded && !file.error) untrack(() => void file.load())
  })
  function editor(host: HTMLElement) {
    void version
    view = untrack(() =>
      openEditor({
        parent: host,
        path: file.path,
        text: file.text,
        locked: !!file.locked,
        change: (text) => (file.text = text),
        selection: (some) => (selected = some),
        save: () => void file.save()
      })
    )
    const { scroll } = untrack(() => file)
    requestAnimationFrame(() => view && (view.scrollDOM.scrollTop = scroll))
    view.focus()
    const opened = view
    return () => {
      file.scroll = opened.scrollDOM.scrollTop
      opened.destroy()
    }
  }
  async function reload() {
    if (
      file.dirty &&
      !(await servers.asker.ask({
        title: 'Discard your changes?',
        detail: 'The version on the server replaces what you typed.',
        confirm: 'Reload',
        tone: 'danger'
      }))
    )
      return
    file.scroll = view?.scrollDOM.scrollTop ?? 0
    await file.load()
    version++
  }
  function share() {
    if (!view) return
    const { from, to } = view.state.selection.main
    const some = from !== to
    const first = view.state.doc.lineAt(from).number
    const last = view.state.doc.lineAt(to).number
    const lines = some ? (first === last ? `, line ${first}` : `, lines ${first}–${last}`) : ''
    const where = server?.name + (server?.environment === 'production' ? ' (production)' : '')
    const text = some ? view.state.sliceDoc(from, to) : file.text
    const language = /\.([a-z0-9]{1,8})$/i.exec(file.path)?.[1].toLowerCase() ?? 'text'
    void attachToChat({ kind: 'code', title: `${file.path}${lines} on ${where}`, lang: language, text })
  }
  async function download() {
    try {
      if (await servers.browser(file.server).request('download', { path: file.path }))
        app.toast('Downloaded.', 'success')
    } catch (error) {
      app.error(error)
    }
  }
</script>

<div class="@container flex min-w-0 grow flex-col bg-well">
  <div class="flex h-9 shrink-0 items-center gap-1 border-b bg-background pr-2 pl-3">
    <span class="flex min-w-0 font-mono text-xs text-muted-foreground" title={file.path}>
      <span class="hidden min-w-0 shrink-[99] truncate @lg:inline"
        >{parent(file.path).replace(/\/$/, '')}/</span
      >
      <span class="min-w-0 truncate text-secondary-foreground">{basename(file.path)}</span>
    </span>
    <span class="ml-2 hidden shrink-0 text-xs text-secondary-foreground @lg:inline">{server?.name}</span
    >
    <EnvTag environment={server?.environment ?? 'none'} class="ml-1 mr-auto" />
    <Tip text={selected ? 'Send selection to chat' : 'Send to chat'}
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="sm"
          disabled={!file.loaded}
          onclick={share}
          ><Message /><span class="sr-only @lg:not-sr-only"
            >{selected ? 'Send selection to chat' : 'Send to chat'}</span
          ></Button
        >{/snippet}</Tip
    >
    <Tip text="Download"
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label="Download"
          onclick={download}><Download /></Button
        >{/snippet}</Tip
    >
    <Tip text="Reload from server"
      >{#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-sm"
          aria-label="Reload from server"
          disabled={file.loading || !server?.connected}
          onclick={reload}><Reload /></Button
        >{/snippet}</Tip
    >
    {#if !file.locked}
      <Tip text="Save" keys="Ctrl S"
        >{#snippet children({ props })}<Button
            {...props}
            size="sm"
            class="ml-1"
            disabled={!file.dirty || file.saving || !server?.connected}
            onclick={() => void file.save()}
            >{file.saving ? 'Saving…' : file.dirty ? 'Save' : 'Saved'}</Button
          >{/snippet}</Tip
      >
    {/if}
  </div>
  {#if file.locked}
    <p
      transition:fade
      class="flex shrink-0 items-center gap-2 border-b bg-background px-3 py-1.5 text-xs text-muted-foreground"
    >
      <Lock class="size-3.5" />{file.locked}
    </p>
  {/if}
  {#if file.loaded}
    {#if !server?.connected}
      <div
        transition:fade
        class="flex shrink-0 items-center gap-2 border-b bg-background px-3 py-1.5 text-sm"
      >
        <span class="text-muted-foreground">{server?.name} is disconnected. Reconnect to save.</span>
        <Button
          class="ml-auto"
          size="sm"
          variant="secondary"
          onclick={() => void servers.launch(tab.server)}>Reconnect</Button
        >
      </div>
    {/if}
    {#key version}<div class="min-h-0 grow overflow-hidden" {@attach editor}></div>{/key}
  {:else if file.error}
    <Empty title="Could not open this file" text={file.error}>
      <Button onclick={() => void file.load()}>Try again</Button>
      <Button variant="outline" onclick={download}>Download instead</Button>
    </Empty>
  {:else if !server?.connected && !file.loading}
    <Empty title="{server?.name} is disconnected" text="Connect to open {file.path}.">
      <Button onclick={() => void servers.launch(tab.server)}>Connect</Button>
    </Empty>
  {:else}
    <div in:fade class="m-auto flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner />Opening file
    </div>
  {/if}
</div>
