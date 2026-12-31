/** Syntax colors for code, diffs, the editor and SQL. Quiet on purpose: names stay near the text color. */
export const syntax = {
  text: '#d6d6d6',
  comment: '#7d7d7d',
  punctuation: '#a3a3a3',
  keyword: '#c3a6f2',
  string: '#a3cf9b',
  number: '#e6b380',
  function: '#8dbbf7',
  type: '#7fcbc8',
  property: '#c6d3e3',
  tag: '#ec9f9f',
  link: '#8dbbf7'
}

const rule = (foreground: string, scope: string[], fontStyle?: string) => ({
  scope,
  settings: { foreground, ...(fontStyle ? { fontStyle } : {}) }
})

export const shikiTheme = {
  name: 'hwork',
  type: 'dark' as const,
  fg: syntax.text,
  bg: '#00000000',
  colors: {},
  settings: [
    { settings: { foreground: syntax.text } },
    rule(syntax.comment, ['comment', 'punctuation.definition.comment', 'string.quoted.docstring']),
    rule(syntax.punctuation, [
      'punctuation',
      'meta.brace',
      'keyword.operator',
      'storage.type.function.arrow'
    ]),
    rule(syntax.keyword, [
      'keyword',
      'storage',
      'variable.language',
      'keyword.operator.new',
      'keyword.operator.expression',
      'keyword.operator.logical.python',
      'keyword.control.svelte',
      'entity.name.tag.css',
      'markup.heading'
    ]),
    rule(syntax.string, [
      'string',
      'punctuation.definition.string',
      'constant.character',
      'markup.inline.raw'
    ]),
    rule(syntax.number, [
      'constant.numeric',
      'constant.language',
      'constant.other',
      'support.constant',
      'keyword.other.unit'
    ]),
    rule(syntax.function, ['entity.name.function', 'support.function', 'meta.function-call.generic']),
    rule(syntax.type, [
      'entity.name.type',
      'entity.name.class',
      'entity.other.inherited-class',
      'support.type.primitive',
      'support.class',
      'entity.name.namespace',
      'entity.other.attribute-name.class.css'
    ]),
    rule(syntax.property, [
      'variable.other.property',
      'variable.other.object.property',
      'support.type.property-name',
      'meta.object-literal.key',
      'entity.other.attribute-name'
    ]),
    rule(syntax.tag, ['entity.name.tag', 'support.class.component']),
    rule(syntax.link, ['markup.underline.link', 'string.other.link']),
    rule(syntax.text, ['markup.bold'], 'bold'),
    rule(syntax.text, ['markup.italic'], 'italic')
  ]
}
