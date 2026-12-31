import type { HighlighterCore } from 'shiki/core'
import { shikiTheme } from './theme'

export type Token = { text: string; color?: string; style?: number }

/** Grammars load on first use. Keys are the names accepted by `highlight`. */
const grammars: Record<string, () => Promise<any>> = {
  astro: () => import('shiki/langs/astro.mjs'),
  bat: () => import('shiki/langs/bat.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cmake: () => import('shiki/langs/cmake.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  csv: () => import('shiki/langs/csv.mjs'),
  dart: () => import('shiki/langs/dart.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  elixir: () => import('shiki/langs/elixir.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  haskell: () => import('shiki/langs/haskell.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  http: () => import('shiki/langs/http.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  less: () => import('shiki/langs/less.mjs'),
  log: () => import('shiki/langs/log.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  make: () => import('shiki/langs/make.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  nginx: () => import('shiki/langs/nginx.mjs'),
  perl: () => import('shiki/langs/perl.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  prisma: () => import('shiki/langs/prisma.mjs'),
  proto: () => import('shiki/langs/proto.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  r: () => import('shiki/langs/r.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  scala: () => import('shiki/langs/scala.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  shellsession: () => import('shiki/langs/shellsession.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  terraform: () => import('shiki/langs/terraform.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  zig: () => import('shiki/langs/zig.mjs')
}

const aliases: Record<string, string> = {
  bash: 'shellscript',
  cc: 'cpp',
  cjs: 'javascript',
  cmd: 'bat',
  conf: 'ini',
  console: 'shellsession',
  cs: 'csharp',
  csproj: 'xml',
  cts: 'typescript',
  cxx: 'cpp',
  dockerfile: 'docker',
  editorconfig: 'ini',
  env: 'ini',
  ex: 'elixir',
  exs: 'elixir',
  fish: 'shellscript',
  golang: 'go',
  gql: 'graphql',
  h: 'c',
  hcl: 'terraform',
  hpp: 'cpp',
  hs: 'haskell',
  htm: 'html',
  js: 'javascript',
  json5: 'jsonc',
  kt: 'kotlin',
  makefile: 'make',
  mariadb: 'sql',
  markdn: 'markdown',
  md: 'markdown',
  mdx: 'markdown',
  mjs: 'javascript',
  mk: 'make',
  mts: 'typescript',
  mysql: 'sql',
  patch: 'diff',
  pgsql: 'sql',
  pl: 'perl',
  postgres: 'sql',
  postgresql: 'sql',
  properties: 'ini',
  props: 'xml',
  protobuf: 'proto',
  ps1: 'powershell',
  psm1: 'powershell',
  pwsh: 'powershell',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sass: 'scss',
  sh: 'shellscript',
  shell: 'shellscript',
  sqlite: 'sql',
  svg: 'xml',
  targets: 'xml',
  terminal: 'shellsession',
  tf: 'terraform',
  ts: 'typescript',
  tsql: 'sql',
  xaml: 'xml',
  yml: 'yaml',
  zsh: 'shellscript'
}

/** Language for a fence name, extension or path. Undefined means plain text. */
export function languageOf(value: string): string | undefined {
  const name = (value.split(/[/\\]/).pop() ?? '').toLowerCase()
  if (/^(tsconfig|jsconfig).*\.json$/.test(name)) return 'jsonc'
  const key = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name
  return Object.hasOwn(grammars, key) ? key : Object.hasOwn(aliases, key) ? aliases[key] : undefined
}

let core: Promise<HighlighterCore> | undefined
const loading = new Map<string, Promise<unknown>>()

async function ready(lang: string) {
  core ??= Promise.all([import('shiki/core'), import('shiki/engine/javascript')]).then(
    ([shiki, engine]) =>
      shiki.createHighlighterCore({
        themes: [shikiTheme],
        langs: [],
        engine: engine.createJavaScriptRegexEngine({ forgiving: true })
      })
  )
  const highlighter = await core
  if (!loading.has(lang)) {
    const load = grammars[lang]().then((grammar) => highlighter.loadLanguage(grammar.default))
    loading.set(lang, load)
    load.catch(() => loading.delete(lang))
  }
  await loading.get(lang)
  return highlighter
}

const maxCharacters = 400_000
const chunk = 250
const cache = new Map<string, Token[][]>()
const plain = (code: string): Token[][] => code.split('\n').map((text) => [{ text }])

/** The finished result when this text was highlighted before, so remounted code does not flash. */
export function highlighted(code: string, lang = '') {
  const name = languageOf(lang)
  return name ? cache.get(name + '\n' + code) : undefined
}

/**
 * Tokens per line. Falls back to plain text for unknown languages, very large input or a broken
 * grammar, so callers never need an error path. Text that is still arriving is not kept. Long input yields to the interface between chunks.
 */
export async function highlight(
  code: string,
  lang?: string,
  signal?: AbortSignal,
  keep = true
): Promise<Token[][]> {
  code = code.replace(/\r\n?/g, '\n')
  const name = lang && languageOf(lang)
  if (!name || code.length > maxCharacters) return plain(code)
  const key = name + '\n' + code
  const known = cache.get(key)
  if (known) return known
  try {
    const highlighter = await ready(name)
    const source = code.split('\n')
    const lines: Token[][] = []
    let state: any
    for (let i = 0; i < source.length; i += chunk) {
      if (signal?.aborted) return plain(code)
      if (i) await new Promise((resolve) => setTimeout(resolve))
      const part = highlighter.codeToTokensBase(source.slice(i, i + chunk).join('\n'), {
        lang: name,
        theme: 'hwork',
        grammarState: state,
        tokenizeMaxLineLength: 2000
      })
      state = highlighter.getLastGrammarState(part)
      for (const line of part)
        lines.push(line.map((t) => ({ text: t.content, color: t.color, style: t.fontStyle })))
    }
    if (!keep) return lines
    cache.set(key, lines)
    if (cache.size > 300) cache.delete(cache.keys().next().value!)
    return lines
  } catch {
    return plain(code)
  }
}

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
export const escape = (text: string) => text.replace(/[&<>"]/g, (char) => entities[char])

/** Escaped HTML for one line. `marks` are character ranges wrapped in <mark>, used by word-level diffs. */
export function lineHtml(tokens: Token[], marks: [number, number][] = []) {
  let html = ''
  let at = 0
  for (const token of tokens) {
    const end = at + token.text.length
    const cuts = [at, end]
    for (const [from, to] of marks) {
      if (from > at && from < end) cuts.push(from)
      if (to > at && to < end) cuts.push(to)
    }
    cuts.sort((a, b) => a - b)
    let inner = ''
    for (let i = 0; i < cuts.length - 1; i++) {
      const text = escape(token.text.slice(cuts[i] - at, cuts[i + 1] - at))
      inner += marks.some(([from, to]) => from <= cuts[i] && to >= cuts[i + 1])
        ? '<mark>' + text + '</mark>'
        : text
    }
    const style =
      (token.color && /^#[\da-f]{3,8}$/i.test(token.color) ? 'color:' + token.color + ';' : '') +
      (token.style && token.style > 0
        ? (token.style & 1 ? 'font-style:italic;' : '') + (token.style & 2 ? 'font-weight:600;' : '')
        : '')
    html += style ? '<span style="' + style + '">' + inner + '</span>' : inner
    at = end
  }
  return html
}

/** Escaped HTML for a whole block, for Markdown code fences. Put it in <pre><code>. */
export async function highlightHtml(code: string, lang?: string, signal?: AbortSignal, keep = true) {
  return (await highlight(code, lang, signal, keep)).map((line) => lineHtml(line)).join('\n')
}
