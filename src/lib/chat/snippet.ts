/** What a snippet came from. It only decides the icon and how the text is coloured. */
export type SnippetKind = 'terminal' | 'code' | 'query' | 'data' | 'error'
export type Snippet = { kind: SnippetKind; title: string; lang: string; text: string }
export type Part = { text: string } | { code: string; lang: string }

/** The longest snippet a message carries. Terminal output keeps its end, everything else its start. */
export const snippetLimit = 40_000
const kinds: SnippetKind[] = ['terminal', 'code', 'query', 'data', 'error']
const attached =
  /^(`{3,})([\w+#.-]*) attached="([^"\n]*)" kind=([a-z]+)[ \t]*\n([\s\S]*?)\n\1[ \t]*(?:\n|$)/gm

function trim(text: string, kind: SnippetKind) {
  const body = text.replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '')
  if (body.length <= snippetLimit) return body
  return kind === 'terminal'
    ? '[earlier output left out]\n' + body.slice(-snippetLimit)
    : body.slice(0, snippetLimit) + '\n[the rest was left out]'
}

/** Writes a snippet as a fenced block its own content cannot close. Models read it as plain Markdown. */
export function pack({ kind, title, lang, text }: Snippet) {
  const body = trim(text, kind)
  if (!body) return ''
  const longest = Math.max(2, ...Array.from(body.matchAll(/`+/g), (run) => run[0].length))
  const fence = '`'.repeat(longest + 1)
  const name = title.replace(/"/g, "'").replace(/\s+/g, ' ').trim()
  return `${fence}${lang.replace(/[^\w+#.-]/g, '')} attached="${name}" kind=${kind}\n${body}\n${fence}`
}

/** Splits a message into what was typed and what was attached. */
export function unpack(message: string): { text: string; snippets: Snippet[] } {
  const snippets: Snippet[] = []
  if (!message.includes(' attached="')) return { text: message, snippets }
  const text = message.replace(attached, (whole, _, lang, title, kind, body) => {
    if (!kinds.includes(kind)) return whole
    snippets.push({ kind, title, lang, text: body })
    return ''
  })
  return { text: snippets.length ? text.trim() : text, snippets }
}

/** The message as it is stored and sent: the typed text first, then every snippet. */
export const compose = (text: string, snippets: Snippet[]) =>
  snippets.length ? [text.trim(), ...snippets.map(pack)].filter(Boolean).join('\n\n') : text

/** Rows read back from an attached Markdown table, with whatever was written below it. */
export type Sheet = { columns: string[]; rows: string[][]; note: string }

/** Reads a snippet that starts with a Markdown table. Null when it holds anything else. */
export function sheet(text: string): Sheet | null {
  const lines = text.split('\n')
  if (!lines[0].startsWith('|') || !/^\|(?: *:?-+:? *\|)+ *$/.test(lines[1] ?? '')) return null
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||(?<!\\)\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim().replace(/\\\|/g, '|'))
  const columns = cells(lines[0])
  let end = 2
  while (lines[end]?.startsWith('|')) end++
  // A table cut at the size limit can end inside a row, which then has fewer cells.
  const rows = lines.slice(2, end).map((line) => {
    const row = cells(line)
    return columns.map((_, i) => row[i] ?? '')
  })
  return { columns, rows, note: lines.slice(end).join(' ').trim() }
}

/** One line for lists that have no room for a card, such as the queue. */
export function summary(message: string) {
  const { text, snippets } = unpack(message)
  return text || snippets.map((s) => s.title).join(', ')
}

/** Separates fenced code from the words around it. Everything else stays exactly as typed. */
export function fences(text: string): Part[] {
  const parts: Part[] = []
  let at = 0
  const words = (end: number) => {
    const value = text.slice(at, end).replace(/^\n+|\s+$/g, '')
    if (value) parts.push({ text: value })
  }
  for (const match of text.matchAll(/^(`{3,})([^`\n]*)\n([\s\S]*?)\n?^\1[ \t]*$/gm)) {
    words(match.index)
    parts.push({ code: match[3], lang: match[2].trim().split(/\s/)[0] })
    at = match.index + match[0].length
  }
  words(text.length)
  return parts
}

/** A language for a fence that names none. Undefined when it could be anything. */
export function guess(code: string): string | undefined {
  const text = code.trim()
  if (/^[[{]/.test(text) && /[\]}]$/.test(text)) {
    try {
      JSON.parse(text)
      return 'json'
    } catch {
      // Not JSON after all.
    }
  }
  if (/^(diff --git |--- .+\n\+\+\+ |@@ -\d)/m.test(text)) return 'diff'
  if (
    /^(select|with|insert into|update|delete from|create (table|index|view)|alter table)\b[\s\S]*\b(from|as|values|set|on|add|where|\()/i.test(
      text
    )
  )
    return 'sql'
  if (
    /^(#!.*\b(ba|z)?sh\b|\$ |(sudo|npm|npx|pnpm|git|cd|docker|curl|ssh|apt|systemctl|pip|cargo) )/.test(
      text
    )
  )
    return 'shellscript'
  if (/^<(!doctype|[a-z][\w-]*[\s>])/i.test(text)) return 'html'
  if (/^(import .+ from ['"]|export |const |let |function |async function )/m.test(text))
    return 'typescript'
  if (/^(def \w+\(|from [\w.]+ import |class \w+.*:$)/m.test(text)) return 'python'
  return
}
