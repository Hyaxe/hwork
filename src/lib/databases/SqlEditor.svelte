<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { closeCompletion } from '@codemirror/autocomplete'
  import { EditorView } from '@codemirror/view'
  import { createState, language, languageFor, markProblem } from './editor'
  import { toggleLineComment } from '@codemirror/commands'
  import { uppercase as capitalize, format } from './format'
  import { databases, type QueryTab } from './state.svelte'
  import type { Engine } from './types'

  /** One editor per tab. Undo history, cursor and scroll live on the tab, so switching loses nothing. */
  let { tab, engine }: { tab: QueryTab; engine: Engine } = $props()
  let host: HTMLElement
  let view = $state.raw<EditorView>()

  const session = $derived(databases.session(tab.connection))
  const tables = $derived(
    session?.schemas.flatMap((s) =>
      (s.tables ?? []).map((t) => ({
        schema: s.name,
        name: t.name,
        kind: /view/i.test(t.type) ? ('view' as const) : ('table' as const),
        columns: [],
        indexes: [],
        foreignKeys: [],
        rows: null
      }))
    ) ?? []
  )
  export function comment() {
    if (view) toggleLineComment(view)
  }
  export function uppercase() {
    if (!view) return
    const selection = view.state.selection.main
    const from = selection.empty ? 0 : selection.from,
      to = selection.empty ? view.state.doc.length : selection.to
    view.dispatch({ changes: { from, to, insert: capitalize(view.state.sliceDoc(from, to)) } })
  }
  $effect(() => {
    if (tab.running && view) untrack(() => closeCompletion(view!))
  })
  const problem = $derived(tab.outcome?.problem)

  export function insert(text: string) {
    if (!view) return
    const { from, to } = view.state.selection.main
    const before = view.state.sliceDoc(Math.max(0, from - 1), from)
    const value = before && !/[\s(.,]/.test(before) ? ' ' + text : text
    view.dispatch({
      changes: { from, to, insert: value },
      selection: { anchor: from + value.length },
      scrollIntoView: true
    })
    view.focus()
  }
  export function goto(from: number, to = from) {
    if (!view) return
    const end = view.state.doc.length
    view.dispatch({
      selection: { anchor: Math.min(from, end), head: Math.min(to, end) },
      scrollIntoView: true
    })
    view.focus()
  }
  export const focus = () => view?.focus()

  onMount(() => {
    const target = tab
    const state =
      target.editor && target.editor.doc.toString() === target.sql
        ? target.editor
        : createState(
            target.sql,
            {
              run: () => void databases.run(target),
              runAll: () => void databases.run(target, { all: true }),
              save: () => void databases.store(target),
              format: () => (target.sql = format(target.sql))
            },
            languageFor(engine, tables, session, tab.schema),
            (state) => {
              target.sql = state.doc.toString()
              const { from, to } = state.selection.main
              target.selection = { from, to }
            }
          )
    view = new EditorView({ state, parent: host })
    const { from, to } = view.state.selection.main
    target.selection = { from, to }
    const top = target.scroll
    requestAnimationFrame(() => view && (view.scrollDOM.scrollTop = top))
    return () => {
      target.editor = view!.state
      target.scroll = view!.scrollDOM.scrollTop
      view!.destroy()
    }
  })

  $effect(() => {
    view?.dispatch({ effects: language.reconfigure(languageFor(engine, tables, session, tab.schema)) })
  })
  $effect(() => {
    const text = tab.sql
    if (!view) return
    untrack(() => {
      if (view!.state.doc.toString() === text) return
      const at = Math.min(view!.state.selection.main.head, text.length)
      view!.dispatch({
        changes: { from: 0, to: view!.state.doc.length, insert: text },
        selection: { anchor: at }
      })
    })
  })
  $effect(() => {
    const at = problem
    if (!view) return
    const valid =
      at?.from !== undefined &&
      at.to !== undefined &&
      untrack(() => tab.sql.slice(at.from, at.to)) === at.found
    view.dispatch({ effects: markProblem.of(valid ? { from: at!.from!, to: at!.to! } : null) })
  })
</script>

<div bind:this={host} class="h-full min-h-0 bg-well" data-sql-editor></div>
