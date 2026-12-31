<script lang="ts">
  import { onMount } from 'svelte'
  import { EditorView } from '@codemirror/view'
  import { readOnly } from './editor'
  import { layout } from './format'
  import type { Engine } from './types'
  let { sql, engine }: { sql: string; engine: Engine } = $props()
  let host: HTMLElement
  onMount(() => {
    const view = new EditorView({ state: readOnly(layout(sql), engine), parent: host })
    return () => view.destroy()
  })
</script>

<div bind:this={host} class="h-full min-h-0 bg-well"></div>
