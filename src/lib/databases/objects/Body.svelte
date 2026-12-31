<script lang="ts">
  import { onMount } from 'svelte'
  import { EditorView } from '@codemirror/view'
  import { createState, languageFor } from '../editor'
  import { layout } from '../format'
  import type { Engine } from '../types'
  import type { Definition } from './objects'
  let { d, engine, save, run }: { d: Definition; engine: Engine; save: () => void; run: () => void } =
    $props()
  let host: HTMLDivElement
  onMount(() => {
    const format = () =>
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: layout(view.state.doc.toString()) }
      })
    const view = new EditorView({
      parent: host,
      state: createState(
        d.sql ?? '',
        { run, runAll: run, save, format },
        languageFor(engine, []),
        (s) => {
          if (s.doc !== previous) {
            previous = s.doc
            d.sql = s.doc.toString()
          }
        }
      )
    })
    let previous = view.state.doc
    return () => view.destroy()
  })
</script>

<div bind:this={host} class="min-h-24 grow overflow-hidden bg-well"></div>
