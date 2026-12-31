import type { Session } from './sessions.svelte'
import {
  type CompletionContext,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  acceptCompletion,
  type Completion
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from '@codemirror/commands'
import {
  MariaSQL,
  MSSQL,
  MySQL,
  PostgreSQL,
  SQLite,
  StandardSQL,
  sql,
  type SQLNamespace
} from '@codemirror/lang-sql'
import { bracketMatching, HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import {
  Compartment,
  EditorState,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension
} from '@codemirror/state'
import {
  Decoration,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { syntax } from '$lib/code/theme'
import { ident, statementAt, statements } from './sql'
import type { Engine, Table } from './types'

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: syntax.keyword },
  { tag: [tags.string, tags.special(tags.string)], color: syntax.string },
  { tag: [tags.number, tags.bool, tags.null], color: syntax.number },
  { tag: [tags.lineComment, tags.blockComment], color: syntax.comment },
  { tag: [tags.typeName], color: syntax.type },
  { tag: [tags.standard(tags.name)], color: syntax.function },
  {
    tag: [tags.operator, tags.punctuation, tags.separator, tags.paren, tags.brace, tags.squareBracket],
    color: syntax.punctuation
  }
])

export const theme = EditorView.theme(
  {
    '&': {
      height: '100%',
      color: 'var(--foreground)',
      backgroundColor: 'var(--well)',
      fontSize: 'var(--code-size)'
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: 'var(--font-code)',
      fontWeight: '350',
      fontVariantLigatures: 'none',
      lineHeight: '20px',
      overflow: 'auto'
    },
    '.cm-content': { padding: '10px 0', caretColor: 'var(--foreground)' },
    '.cm-line': { padding: '0 16px 0 10px' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)', borderLeftWidth: '1.5px' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
      {
        background: 'color-mix(in oklab, var(--working) 32%, transparent)'
      },
    '.cm-gutters': {
      backgroundColor: 'var(--well)',
      color: 'var(--faint)',
      border: 'none',
      paddingLeft: '8px'
    },
    '.cm-lineNumbers .cm-gutterElement': {
      minWidth: '28px',
      padding: '0 6px 0 4px',
      fontVariantNumeric: 'tabular-nums'
    },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--secondary-foreground)' },
    '.cm-statement': { backgroundColor: 'var(--muted)' },
    '.cm-placeholder': { color: 'var(--faint)' },
    '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
      backgroundColor: 'var(--selected)',
      outline: 'none'
    },
    '.cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'transparent' },
    '.cm-selectionMatch': { backgroundColor: 'var(--selected)' },
    '.cm-searchMatch': { backgroundColor: 'color-mix(in oklab, var(--waiting) 28%, transparent)' },
    '.cm-searchMatch-selected': {
      backgroundColor: 'color-mix(in oklab, var(--waiting) 48%, transparent)'
    },
    '.cm-problem': {
      textDecoration: 'underline wavy var(--destructive)',
      textDecorationSkipInk: 'none',
      textUnderlineOffset: '4px',
      backgroundColor: 'color-mix(in oklab, var(--destructive) 14%, transparent)'
    },
    '.cm-tooltip': {
      border: 'none',
      borderRadius: 'var(--radius-lg)',
      background: 'color-mix(in oklab, var(--popover) 94%, transparent)',
      backdropFilter: 'blur(20px)',
      boxShadow: 'var(--shadow-float)',
      overflow: 'hidden'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': {
      fontFamily: 'var(--font-code)',
      fontWeight: '350',
      fontSize: 'calc(var(--ui-size) - 1px)',
      maxHeight: '264px',
      minWidth: '240px',
      padding: '4px'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      height: '26px',
      padding: '0 8px',
      borderRadius: 'var(--radius-md)',
      color: 'var(--secondary-foreground)'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      background: 'var(--selected)',
      color: 'var(--foreground)'
    },
    '.cm-completionLabel': { flex: '1 1 auto' },
    '.cm-completionMatchedText': { textDecoration: 'none', color: syntax.function },
    '.cm-completionDetail': {
      fontStyle: 'normal',
      fontFamily: 'var(--font-ui)',
      fontSize: 'calc(var(--ui-size) - 2px)',
      color: 'var(--faint)',
      marginLeft: 'auto'
    },
    '.cm-panels': {
      backgroundColor: 'var(--card)',
      color: 'var(--foreground)',
      borderColor: 'var(--border)'
    },
    '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
    '.cm-panel.cm-search': {
      padding: '8px 36px 8px 12px',
      fontSize: 'calc(var(--ui-size) - 1px)',
      fontFamily: 'var(--font-ui)'
    },
    '.cm-panel.cm-search label': {
      color: 'var(--muted-foreground)',
      fontSize: 'calc(var(--ui-size) - 1px)'
    },
    '.cm-panel.cm-search [name=close]': {
      top: '8px',
      right: '12px',
      fontSize: '18px',
      color: 'var(--muted-foreground)'
    },
    '.cm-textfield': {
      height: '24px',
      border: 'none',
      borderRadius: 'var(--radius-sm)',
      backgroundColor: 'var(--muted)',
      boxShadow: 'inset 0 0 0 1px var(--input)',
      fontSize: 'calc(var(--ui-size) - 1px)'
    },
    '.cm-button': {
      height: '24px',
      border: 'none',
      borderRadius: 'var(--radius-sm)',
      backgroundImage: 'none',
      backgroundColor: 'var(--accent)',
      color: 'var(--foreground)',
      fontSize: 'calc(var(--ui-size) - 1px)'
    }
  },
  { dark: true }
)

const dialects = {
  postgres: PostgreSQL,
  mysql: MySQL,
  mariadb: MariaSQL,
  mssql: MSSQL,
  sqlite: SQLite,
  duckdb: PostgreSQL,
  firebird: StandardSQL
}

function namespace(tables: Table[], engine: Engine): SQLNamespace {
  const schemas: Record<string, Record<string, SQLNamespace>> = {}
  for (const table of tables) {
    const children: Completion[] = table.columns.map((c) => ({
      label: c.name,
      apply: ident(c.name, engine),
      type: 'property',
      detail: c.type.toLowerCase() + (c.primary ? ' key' : ''),
      boost: 2
    }))
    const self: Completion = {
      label: table.name,
      apply: ident(table.name, engine),
      type: 'type',
      detail: table.kind,
      boost: 1
    }
    ;(schemas[table.schema || 'main'] ??= {})[table.name] = { self, children } as SQLNamespace
  }
  const names = Object.keys(schemas)
  return names.length === 1 ? schemas[names[0]] : (schemas as SQLNamespace)
}

export const language = new Compartment()
export function languageFor(
  engine: Engine,
  tables: Table[],
  session?: Session,
  schema = ''
): Extension {
  const dialect = dialects[engine]
  const completion = async (ctx: CompletionContext) => {
    if (!session) return null
    const token = ctx.matchBefore(/[\w$]*\.?[\w$]*/)
    if (!token || (!token.text && !ctx.explicit)) return null
    const parts = token.text.split('.'),
      word = parts.pop()!,
      prefix = parts[0]
    const options: Completion[] = []
    const add = (name: string, type: string, detail: string) =>
      options.push({ label: name, apply: ident(name, engine), type, detail })
    if (!prefix) for (const s of session.schemas) add(s.name, 'namespace', 'schema')
    try {
      if (prefix && session.schema(prefix)) {
        await session.open(prefix)
        for (const t of session.schema(prefix)?.tables ?? []) add(t.name, 'type', t.type)
      } else {
        const source = ctx.state.doc.toString()
        for (const m of source.matchAll(
          /\b(?:from|join|update|into)\s+(?:["\x60\[]?([\w$]+)["\x60\]]?\.)?["\x60\[]?([\w$]+)["\x60\]]?(?:\s+(?:as\s+)?(?!where\b|join\b|left\b|right\b|group\b|order\b|on\b|limit\b|set\b)(\w+))?/gi
        )) {
          const [, owner, table, alias] = m
          if (alias && !prefix) add(alias, 'variable', table)
          if (prefix && ![alias, table].some((v) => v?.toLowerCase() === prefix.toLowerCase())) continue
          const scope = owner || schema
          const name =
            session.schema(scope)?.tables?.find((t) => t.name.toLowerCase() === table.toLowerCase())
              ?.name ?? table
          for (const field of await session.columns(scope, name))
            add(field.name, 'property', name + ' ' + field.type)
          if (ctx.aborted) return null
        }
      }
    } catch {
      return null
    }
    return { from: ctx.pos - word.length, options, validFor: /^[\w$]*$/ }
  }
  return [
    sql({
      dialect,
      schema: namespace(tables, engine),
      defaultSchema: new Set(tables.map((t) => t.schema)).size > 1 ? schema : undefined,
      upperCaseKeywords: true
    }),
    dialect.language.data.of({ autocomplete: completion })
  ]
}

export const markProblem = StateEffect.define<{ from: number; to: number } | null>()
const problemMark = Decoration.mark({ class: 'cm-problem' })
const problems = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    if (transaction.docChanged) value = Decoration.none
    for (const effect of transaction.effects)
      if (effect.is(markProblem))
        value = effect.value
          ? Decoration.set(problemMark.range(effect.value.from, effect.value.to))
          : Decoration.none
    return value
  },
  provide: (field) => EditorView.decorations.from(field)
})

/** With several statements in the editor, shows which one Ctrl+Enter runs. */
const statementLine = Decoration.line({ class: 'cm-statement' })
const currentStatement = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = this.build(view)
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet) this.decorations = this.build(update.view)
    }
    build(view: EditorView) {
      const text = view.state.doc.toString()
      const { main } = view.state.selection
      if (text.length > 200_000 || !main.empty || statements(text).length < 2) return Decoration.none
      const found = statementAt(text, main.head)
      if (!found) return Decoration.none
      const builder = new RangeSetBuilder<Decoration>()
      const last = view.state.doc.lineAt(found.to).number
      for (let n = view.state.doc.lineAt(found.from).number; n <= last; n++) {
        const { from } = view.state.doc.line(n)
        builder.add(from, from, statementLine)
      }
      return builder.finish()
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

export type Actions = { run: () => void; runAll: () => void; save: () => void; format: () => void }

export function createState(
  doc: string,
  actions: Actions,
  language0: Extension,
  onChange: (state: EditorState) => void
) {
  const act = (run: () => void) => () => {
    run()
    return true
  }
  return EditorState.create({
    doc,
    extensions: [
      Prec.highest(
        keymap.of([
          { key: 'Mod-Enter', run: act(actions.run) },
          { key: 'Shift-Mod-Enter', run: act(actions.runAll) },
          { key: 'Mod-s', run: act(actions.save) },
          { key: 'Shift-Alt-f', run: act(actions.format) },
          { key: 'Tab', run: acceptCompletion }
        ])
      ),
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentUnit.of('  '),
      bracketMatching(),
      closeBrackets(),
      autocompletion({ icons: false, maxRenderedOptions: 60 }),
      highlightSelectionMatches({ minSelectionLength: 2 }),
      search({ top: false }),
      problems,
      currentStatement,
      syntaxHighlighting(colors),
      language.of(language0),
      placeholder('SELECT …'),
      EditorView.contentAttributes.of({ 'aria-label': 'SQL editor', spellcheck: 'false' }),
      keymap.of([
        ...closeBracketsKeymap,
        ...completionKeymap,
        ...searchKeymap,
        ...historyKeymap,
        { key: 'Tab', run: indentMore, shift: indentLess },
        ...defaultKeymap
      ]),
      theme,
      EditorView.updateListener.of((update) => {
        if (update.docChanged || update.selectionSet) onChange(update.state)
      })
    ]
  })
}

/** Read-only SQL, for DDL. */
export const readOnly = (doc: string, engine: Engine) =>
  EditorState.create({
    doc,
    extensions: [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      EditorView.contentAttributes.of({ 'aria-label': 'Table definition', tabindex: '0' }),
      lineNumbers(),
      syntaxHighlighting(colors),
      sql({ dialect: dialects[engine] }),
      theme
    ]
  })
