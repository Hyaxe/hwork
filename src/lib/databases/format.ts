import { statements, tokenize, type Token } from './sql'

const clauses =
  /^(SELECT|FROM|WHERE|GROUP|ORDER|HAVING|LIMIT|OFFSET|UNION|EXCEPT|INTERSECT|VALUES|SET|RETURNING|WINDOW|FETCH)$/
const joins = /^(JOIN|LEFT|RIGHT|INNER|FULL|CROSS|NATURAL)$/
const functions =
  /^(COUNT|SUM|AVG|MIN|MAX|COALESCE|CAST|REPLACE|LEFT|RIGHT|LOWER|UPPER|ROUND|ABS|LENGTH|SUBSTR|SUBSTRING|TRIM|NULLIF|IFNULL|ISNULL|CONCAT|NOW|DATE|EXTRACT|DATE_TRUNC|ROW_NUMBER|RANK|LAG|LEAD)$/
const keywords = new Set(
  'ADD ALL ALTER AND AS ASC AVG BEGIN BETWEEN BY CASCADE CASE CAST COALESCE COLUMN CONSTRAINT COUNT CREATE CROSS DEFAULT DELETE DESC DISTINCT DROP ELSE END ESCAPE EXCEPT EXISTS EXPLAIN FETCH FOREIGN FROM FULL GROUP HAVING ILIKE IN INNER INSERT INTERSECT INTO IS JOIN LEFT LIKE LIMIT MAX MIN NATURAL NOT NULL NULLS OFFSET ON OR ORDER OUTER OVER PARTITION PRIMARY RECURSIVE REFERENCES RETURNING RIGHT SELECT SET SUM TABLE THEN TOP TRUNCATE UNION UNIQUE UPDATE USING VALUES WHEN WHERE WINDOW WITH'.split(
    ' '
  )
)
export function uppercase(sql: string) {
  let result = sql
  for (const token of tokenize(sql).reverse()) {
    const word = token.text.toUpperCase()
    if (token.kind === 'word' && (keywords.has(word) || functions.test(word)))
      result = result.slice(0, token.from) + word + result.slice(token.from + token.text.length)
  }
  return result
}
type Level = { block: boolean; clause: string; indent: number; wide: boolean; with: boolean }

function formatOne(sql: string) {
  if (/^\s*CREATE\b[^;(]*\b(TRIGGER|PROCEDURE|FUNCTION)\b/i.test(sql)) return sql
  const tokens = tokenize(sql)
  const levels: Level[] = [{ block: true, clause: '', indent: 0, wide: false, with: false }]
  let out = ''
  let previous: Token | undefined
  let between = false
  let cases = 0

  const newline = (indent: number) => {
    out = out.trimEnd()
    if (out) out += '\n' + '  '.repeat(indent)
  }
  const fresh = () => !out || /\n\s*$/.test(out)
  /** A list stays on one line while it is short. */
  const isWide = (index: number) => {
    let depth = 0
    let commas = 0
    let end = index + 1
    for (; end < tokens.length; end++) {
      const { text, kind } = tokens[end]
      if (text === '(') depth++
      else if (text === ')' && --depth < 0) break
      else if (!depth && text === ',') commas++
      else if (!depth && kind === 'word' && clauses.test(text.toUpperCase())) break
    }
    return commas > 0 && (tokens[end]?.from ?? sql.length) - tokens[index].from > 64
  }

  tokens.forEach((token, index) => {
    const level = levels[levels.length - 1]
    const next = tokens[index + 1]
    const last = previous?.kind === 'word' ? previous.text.toUpperCase() : ''
    const upper = token.kind === 'word' ? token.text.toUpperCase() : ''
    const name = previous?.text === '.' || next?.text === '.'
    const call = functions.test(upper) && next?.text === '('

    if (token.kind === 'comment') {
      if (!previous || sql.slice(previous.from, token.from).includes('\n'))
        newline(level.indent + (level.clause ? 1 : 0))
      else if (!fresh()) out += ' '
      out += token.text
      if (token.text.startsWith('--')) newline(level.indent + (level.clause ? 1 : 0))
      previous = token
      return
    }

    if (upper === 'WITH' && !level.clause) level.with = true
    if (level.block && upper && !name && !call) {
      const attached =
        (upper === 'FROM' && last === 'DELETE') ||
        (upper === 'OFFSET' && level.clause === 'LIMIT') ||
        (upper === 'SET' && last === 'DEFAULT')
      if (clauses.test(upper) && !attached) {
        newline(level.indent)
        level.clause = upper
        level.wide = /^(SELECT|SET)$/.test(upper) && isWide(index)
      } else if (joins.test(upper) && !joins.test(last) && last !== 'OUTER') {
        newline(level.indent)
        level.clause = 'JOIN'
      } else if ((upper === 'AND' || upper === 'OR') && !cases) {
        if (upper === 'AND' && between) between = false
        else if (/^(WHERE|HAVING|JOIN)$/.test(level.clause)) newline(level.indent + 1)
      }
      if (upper === 'BETWEEN') between = true
    }
    if (upper === 'CASE') cases++
    if (upper === 'END' && cases) cases--

    let closing = false
    if (token.text === ')' && levels.length > 1) {
      const closed = levels.pop()!
      if (closed.block) newline(closed.indent - 1)
      else closing = true
    }
    const opensCall =
      token.text === '(' &&
      previous?.kind === 'word' &&
      (!keywords.has(last) || functions.test(last)) &&
      !/\bINTO\s+[\w.]+$/i.test(out)
    const tight =
      fresh() ||
      closing ||
      /[(.]$|::$/.test(out) ||
      [',', ';', '.', '::'].includes(token.text) ||
      opensCall
    if (!tight) out += ' '
    out +=
      upper && !name && (call || (keywords.has(upper) && (!functions.test(upper) || joins.test(upper))))
        ? upper
        : token.text

    if (token.text === '(') {
      const sub = next?.kind === 'word' && /^(SELECT|WITH)$/i.test(next.text)
      const line = out.slice(out.lastIndexOf('\n') + 1)
      const depth = (line.length - line.trimStart().length) / 2
      levels.push({
        block: sub,
        clause: '',
        indent: sub ? depth + 1 : level.indent,
        wide: false,
        with: false
      })
      if (sub) newline(depth + 1)
    }
    if (level.block && !name) {
      const starts =
        level.wide &&
        (upper === 'DISTINCT' ||
          ((upper === 'SELECT' || upper === 'SET') && next?.text.toUpperCase() !== 'DISTINCT'))
      if (starts || (token.text === ',' && (level.wide || level.clause === 'VALUES')))
        newline(level.indent + 1)
      else if (token.text === ',' && level.with && !level.clause) newline(level.indent)
    }
    previous = token
  })
  return out.replace(/[ \t]+\n/g, '\n').trim()
}

/** Lays out clauses one per line. Falls back to the original text if anything but whitespace and case would change. */
export function format(sql: string) {
  const list = statements(sql)
  if (!list.length) return sql
  const text =
    list.map((s) => formatOne(s.sql.replace(/;$/, ''))).join(';\n\n') + (/;\s*$/.test(sql) ? ';' : '')
  const bare = (value: string) => value.replace(/[\s;]+/g, '').toLowerCase()
  return bare(text) === bare(sql) ? text : sql
}

/** Puts each column of a one-line CREATE TABLE on its own line. Only whitespace changes. */
export function layout(sql: string) {
  if (sql.includes('\n') || !/^\s*CREATE\s+(TEMP\w*\s+)?TABLE\b/i.test(sql)) return sql
  let out = ''
  let depth = 0
  let from = 0
  for (const token of tokenize(sql)) {
    const gap = sql.slice(from, token.from)
    from = token.from + token.text.length
    if (token.text === ')' && --depth === 0) out += '\n'
    else if (!/\n {2}$/.test(out)) out += gap
    out += token.text
    if (token.text === '(' && ++depth === 1) out = out.slice(0, -1).trimEnd() + ' (\n  '
    else if (token.text === ',' && depth === 1) out += '\n  '
  }
  return out + sql.slice(from)
}
