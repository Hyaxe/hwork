import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import {
  defaultKeymap,
  history,
  historyField,
  historyKeymap,
  indentWithTab
} from '@codemirror/commands'
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
  type LanguageSupport
} from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet
} from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { highlight, languageOf, type Token } from './highlight'
import { syntax } from './theme'

const style = HighlightStyle.define([
  { tag: [t.comment, t.docString], color: syntax.comment },
  { tag: [t.punctuation, t.operator, t.bracket], color: syntax.punctuation },
  { tag: [t.keyword, t.self, t.modifier, t.heading], color: syntax.keyword },
  { tag: [t.string, t.special(t.string), t.character, t.monospace], color: syntax.string },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: syntax.number },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.function(t.definition(t.variableName))
    ],
    color: syntax.function
  },
  { tag: [t.typeName, t.className, t.namespace], color: syntax.type },
  { tag: [t.propertyName, t.attributeName], color: syntax.property },
  { tag: [t.tagName, t.angleBracket], color: syntax.tag },
  { tag: [t.link, t.url], color: syntax.link },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.emphasis, fontStyle: 'italic' }
])

export const theme = EditorView.theme(
  {
    '&': {
      height: '100%',
      fontSize: 'var(--code-size)',
      backgroundColor: 'var(--well)',
      color: syntax.text
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: 'var(--font-code)',
      lineHeight: '1.6',
      overscrollBehavior: 'contain'
    },
    '.cm-content': { padding: '6px 0', caretColor: 'var(--foreground)', fontVariantLigatures: 'none' },
    '.cm-line': { padding: '0 16px 0 6px' },
    '.cm-cursor': { borderLeftColor: 'var(--foreground)', borderLeftWidth: '1.5px' },
    '.cm-gutters': {
      backgroundColor: 'var(--well)',
      color: 'color-mix(in oklab, var(--faint) 85%, transparent)',
      border: 'none'
    },
    '.cm-lineNumbers .cm-gutterElement': {
      minWidth: '38px',
      padding: '0 4px 0 8px',
      fontSize: '0.88em'
    },
    '.cm-foldGutter .cm-gutterElement': {
      width: '14px',
      color: 'var(--faint)',
      opacity: '0',
      transition: 'opacity 120ms'
    },
    '.cm-gutters:hover .cm-foldGutter .cm-gutterElement': { opacity: '1' },
    '.cm-activeLine': { backgroundColor: 'rgb(255 255 255 / 3%)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--foreground)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
      {
        backgroundColor: 'color-mix(in oklab, var(--ring) 32%, transparent)'
      },
    '.cm-selectionMatch': { backgroundColor: 'rgb(255 255 255 / 8%)' },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'rgb(255 255 255 / 14%)', color: 'inherit' },
    '.cm-searchMatch': { backgroundColor: 'color-mix(in oklab, var(--waiting) 28%, transparent)' },
    '.cm-searchMatch-selected': {
      backgroundColor: 'color-mix(in oklab, var(--waiting) 55%, transparent)'
    },
    '.cm-foldPlaceholder': {
      background: 'var(--accent)',
      border: 'none',
      color: 'var(--muted-foreground)',
      padding: '0 6px'
    },
    '.cm-panels': { backgroundColor: 'var(--card)', color: 'var(--foreground)' },
    '.cm-panels-top': { borderBottom: '1px solid var(--border)' },
    '.cm-panel.cm-search': {
      padding: '8px 32px 8px 10px',
      fontFamily: 'var(--font-ui)',
      fontSize: 'calc(var(--ui-size) - 1px)'
    },
    '.cm-panel.cm-search label': {
      color: 'var(--muted-foreground)',
      fontSize: 'calc(var(--ui-size) - 1px)'
    },
    '.cm-panel.cm-search [name=close]': {
      top: '8px',
      right: '10px',
      fontSize: '16px',
      color: 'var(--muted-foreground)'
    },
    '.cm-textfield': {
      height: '26px',
      padding: '0 8px',
      border: 'none',
      borderRadius: '6px',
      backgroundColor: 'var(--muted)',
      boxShadow: 'inset 0 0 0 1px var(--input)',
      fontSize: 'calc(var(--ui-size) - 1px)'
    },
    '.cm-button': {
      height: '26px',
      padding: '0 8px',
      border: 'none',
      borderRadius: '6px',
      background: 'var(--accent)',
      color: 'var(--foreground)',
      fontSize: 'calc(var(--ui-size) - 1px)'
    }
  },
  { dark: true }
)

const natives: Record<string, () => Promise<LanguageSupport>> = {
  javascript: () => import('@codemirror/lang-javascript').then((m) => m.javascript()),
  jsx: () => import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true })),
  typescript: () =>
    import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true })),
  tsx: () =>
    import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true, jsx: true })),
  css: () => import('@codemirror/lang-css').then((m) => m.css()),
  html: () => import('@codemirror/lang-html').then((m) => m.html()),
  json: () => import('@codemirror/lang-json').then((m) => m.json()),
  jsonc: () => import('@codemirror/lang-json').then((m) => m.json()),
  markdown: () => import('@codemirror/lang-markdown').then((m) => m.markdown()),
  python: () => import('@codemirror/lang-python').then((m) => m.python()),
  sql: () => import('@codemirror/lang-sql').then((m) => m.sql())
}

/* Languages without an editor package reuse the diff highlighter as decorations. */
const setTokens = StateEffect.define<DecorationSet>()
const tokenField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setTokens)) return effect.value
    return value.map(transaction.changes)
  },
  provide: (field) => EditorView.decorations.from(field)
})
const marks = new Map<string, Decoration>()
function decorate(lines: Token[][], state: EditorState) {
  const builder = new RangeSetBuilder<Decoration>()
  for (let i = 0; i < lines.length && i < state.doc.lines; i++) {
    let at = state.doc.line(i + 1).from
    for (const token of lines[i]) {
      const end = at + token.text.length
      if (token.color && token.text.trim() && token.color.toLowerCase() !== syntax.text) {
        if (!marks.has(token.color))
          marks.set(token.color, Decoration.mark({ attributes: { style: 'color:' + token.color } }))
        builder.add(at, end, marks.get(token.color)!)
      }
      at = end
    }
  }
  return builder.finish()
}
function fallback(language: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop: AbortController | undefined
  const run = (view: EditorView) => {
    stop?.abort()
    const current = (stop = new AbortController())
    const { doc } = view.state
    void highlight(doc.toString(), language, current.signal).then((lines) => {
      if (!current.signal.aborted && view.state.doc === doc)
        view.dispatch({ effects: setTokens.of(decorate(lines, view.state)) })
    })
  }
  return {
    run,
    extension: [
      tokenField,
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        clearTimeout(timer)
        timer = setTimeout(() => run(update.view), 350)
      })
    ]
  }
}

export type Selection = { from: number; to: number; text: string }

/** Creates an editor. Pass `state` from an earlier `view.state` to restore undo history and the cursor. */
export function createEditor(options: {
  parent: HTMLElement
  text: string
  path: string
  state?: EditorState
  readOnly?: boolean
  change: (text: string) => void
  select: (selection: Selection | null) => void
  save: () => void
}) {
  const language = new Compartment()
  const name = languageOf(options.path)
  const listeners = EditorView.updateListener.of((update) => {
    if (update.docChanged) options.change(update.state.doc.toString())
    if (update.selectionSet || update.docChanged) options.select(selectionOf(update.state))
  })
  const extensions = [
    lineNumbers(),
    foldGutter(),
    highlightActiveLineGutter(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ activateOnTyping: false }),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    indentUnit.of(
      /\n\t/.test(options.text)
        ? '\t'
        : /\n {4}\S/.test(options.text) && !/\n {2}\S/.test(options.text)
          ? '    '
          : '  '
    ),
    EditorState.readOnly.of(!!options.readOnly),
    keymap.of([
      { key: 'Mod-s', preventDefault: true, run: () => (options.save(), true) },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      indentWithTab
    ]),
    syntaxHighlighting(style),
    theme,
    language.of([]),
    listeners
  ]
  // A restored state carries listeners from the closed editor, so only document, cursor and undo are reused.
  const saved = options.state?.toJSON({ history: historyField })
  const state = saved
    ? EditorState.fromJSON(saved, { extensions }, { history: historyField })
    : EditorState.create({ doc: options.text, extensions })
  const view = new EditorView({ state, parent: options.parent })
  if (name && natives[name])
    void natives[name]().then((support) => view.dispatch({ effects: language.reconfigure(support) }))
  else if (name && options.text.length < 200_000) {
    const { run, extension } = fallback(name)
    view.dispatch({ effects: language.reconfigure(extension) })
    run(view)
  }
  return view
}

function selectionOf(state: EditorState): Selection | null {
  const { from, to, empty } = state.selection.main
  if (empty) return null
  const text = state.sliceDoc(from, to)
  if (!text.trim()) return null
  const last = state.doc.lineAt(to)
  return {
    from: state.doc.lineAt(from).number,
    to: last.from === to && to > from ? last.number - 1 : last.number,
    text
  }
}

/** Scrolls to a line and puts the cursor there. */
export function reveal(view: EditorView, line: number) {
  const target = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines))
  view.dispatch({
    selection: { anchor: target.from },
    effects: EditorView.scrollIntoView(target.from, { y: 'center' })
  })
}
