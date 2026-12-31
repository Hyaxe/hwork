/** Turns what a CLI reports into one readable sentence. Providers often nest JSON inside the message. */
function reason(value, fallback) {
  let text = value
  for (let depth = 0; depth < 4 && text; depth++) {
    if (typeof text === 'object') {
      text = text.message ?? text.error ?? text.errors?.[0]
      continue
    }
    const start = String(text).indexOf('{')
    if (start < 0) break
    try {
      const nested = JSON.parse(String(text).slice(start))
      const inner = nested.error?.message ?? nested.message ?? nested.error
      if (!inner) break
      text = inner
    } catch {
      break
    }
  }
  if (typeof text !== 'string') return fallback
  const line = text
    .replace(/\x1b\[[\d;]*m/g, '')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
  if (!line) return fallback
  const clipped = line.length > 600 ? line.slice(0, 599) + '…' : line
  return clipped + hint(clipped)
}

function hint(text) {
  if (
    /model/i.test(text) &&
    /not supported|not found|does not exist|newer version|no access/i.test(text)
  )
    return ' Choose another model, or update the CLI if it is an old version.'
  return ''
}

/** An error whose message came from the CLI and can be shown to the user. */
class ProviderError extends Error {}

module.exports = { reason, ProviderError }
