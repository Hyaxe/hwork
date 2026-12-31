function diagnostic(error, plan, message) {
  const sql = plan.text || ''
  let position = Number(error.position) || null
  let line = Number(error.lineNumber || error.line) || null
  if (position)
    position =
      Array.from(sql)
        .slice(0, position - 1)
        .join('').length + 1
  if (!position && error.code === 'ERR_SQLITE_ERROR') {
    const token =
      /(?:no such (?:table|column|function)|ambiguous column name): (?:main\.)?([\w.$]+)|near "([^"]+)"/i.exec(
        error.message
      )
    const word = token?.[1] || token?.[2]
    if (word) {
      const masked = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'/g, (m) =>
        ' '.repeat(m.length)
      )
      const at = masked.toLowerCase().indexOf(word.toLowerCase())
      if (at >= 0) position = at + 1
    }
    if (!position && /incomplete input/i.test(error.message)) position = sql.trimEnd().length
  }
  if (!line && error.sqlMessage) line = Number(/at line (\d+)/i.exec(error.sqlMessage)?.[1]) || null
  if (position) {
    line = sql.slice(0, position - 1).split('\n').length
    const at = position - 1
    for (const [start, end, original, next] of plan.offsets || []) {
      if (at < start) break
      if (at < end) {
        position = original + 1
        break
      }
      position = at + 1 + next - end
    }
  }
  return { message, position, line, change: error.change }
}
module.exports = { diagnostic }
