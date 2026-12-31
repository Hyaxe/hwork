import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { css } from '@codemirror/lang-css'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { sql } from '@codemirror/lang-sql'
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { syntax } from '$lib/code/theme'
import { theme } from '$lib/databases/editor'

const colors = HighlightStyle.define([
  { tag: tags.comment, color: syntax.comment },
  { tag: [tags.keyword, tags.heading], color: syntax.keyword },
  { tag: [tags.string, tags.special(tags.string)], color: syntax.string },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: syntax.number },
  { tag: tags.function(tags.variableName), color: syntax.function },
  { tag: [tags.typeName, tags.className], color: syntax.type },
  { tag: [tags.propertyName, tags.attributeName], color: syntax.property },
  { tag: tags.tagName, color: syntax.tag },
  { tag: [tags.link, tags.url], color: syntax.link },
  { tag: [tags.punctuation, tags.operator], color: syntax.punctuation }
])
const languages: [RegExp, () => Extension][] = [
  [/\.(json|jsonc|webmanifest)$/i, json],
  [/\.([cm]?js|jsx)$/i, () => javascript({ jsx: true })],
  [/\.([cm]?ts|tsx)$/i, () => javascript({ typescript: true, jsx: true })],
  [/\.(css|scss|less)$/i, css],
  [/\.(html?|xml|svg|vue|svelte|php)$/i, html],
  [/\.(md|markdown)$/i, markdown],
  [/\.pyw?$/i, python],
  [/\.sql$/i, sql]
]

export function openEditor(options: {
  parent: HTMLElement
  path: string
  text: string
  locked: boolean
  change: (text: string) => void
  selection: (some: boolean) => void
  save: () => void
}) {
  return new EditorView({
    parent: options.parent,
    state: EditorState.create({
      doc: options.text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        bracketMatching(),
        highlightSelectionMatches(),
        search({ top: true }),
        languages.find(([pattern]) => pattern.test(options.path))?.[1]() ?? [],
        syntaxHighlighting(colors),
        theme,
        EditorState.readOnly.of(options.locked),
        EditorView.contentAttributes.of({ 'aria-label': options.path, spellcheck: 'false' }),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              options.save()
              return true
            }
          },
          ...searchKeymap,
          ...historyKeymap,
          ...defaultKeymap,
          indentWithTab
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) options.change(update.state.doc.toString())
          if (update.selectionSet || update.docChanged)
            options.selection(!update.state.selection.main.empty)
        })
      ]
    })
  })
}
