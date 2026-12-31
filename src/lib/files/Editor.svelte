<script lang="ts">
  import { onMount } from 'svelte'
  import type { EditorView } from '@codemirror/view'
  import { Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import type { Selection } from '$lib/code/editor'
  import type { Buffer } from './project.svelte'

  let {
    buffer,
    line,
    select,
    save
  }: {
    buffer: Buffer
    line?: { line: number; at: number }
    select: (selection: Selection | null) => void
    save: () => void
  } = $props()

  let host: HTMLElement
  let view = $state.raw<EditorView>()
  let module: typeof import('$lib/code/editor') | undefined

  onMount(() => {
    let gone = false
    // The prop can already point at the next file when this editor closes.
    const own = buffer
    const { revision } = own
    void import('$lib/code/editor').then((loaded) => {
      if (gone) return
      module = loaded
      view = loaded.createEditor({
        parent: host,
        text: own.text,
        path: own.path,
        state: own.editor?.doc.toString() === own.text ? own.editor : undefined,
        change: (text) => (own.text = text),
        select,
        save
      })
      view.contentDOM.setAttribute('aria-label', own.path)
      if (!line) view.scrollDOM.scrollTop = own.scroll
    })
    return () => {
      gone = true
      if (!view) return
      if (own.revision === revision) own.editor = view.state
      own.scroll = view.scrollDOM.scrollTop
      select(null)
      view.destroy()
    }
  })

  $effect(() => {
    if (view && line) module!.reveal(view, line.line)
  })
</script>

<div bind:this={host} class="h-full min-h-0 [&>.cm-editor]:h-full">
  {#if !view}<div transition:fade class="flex h-full items-center justify-center bg-well">
      <Spinner />
    </div>{/if}
</div>
