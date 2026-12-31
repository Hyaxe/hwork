export type FileLink = { path: string; line?: number }

/** A web address or anything else that is not a file on this computer. */
const other = /^(?!file:)[a-z][a-z\d+.-]+:/i
/** Opening a network path would sign in to that computer. */
const network = /^(?:file:)?[/\\]{2}(?![/\\]|localhost\/)/i
const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    // A name such as 100%.md is not encoded.
    return text
  }
}

/** The file and line a link points to, or null when it is not a local file. */
export function fileLink(href: string): FileLink | null {
  if (!href || href.startsWith('#') || other.test(href) || network.test(href)) return null
  let path = decode(href)
  if (/^file:/i.test(path))
    path = path.replace(/^file:(?:\/\/(?:localhost)?)?/i, '').replace(/^\/(?=[a-z]:)/i, '')
  // Decoding can uncover a network path too.
  if (network.test(path)) return null
  const [, file, line] = /^(.*?)(?::(\d+)(?:[:-]\d+)*|#L(\d+)(?:-L?\d+)?)?$/s.exec(path)!.slice(0, 3)
  const at = line ?? /#L(\d+)/.exec(path)?.[1]
  return file ? { path: file, ...(at ? { line: Number(at) } : {}) } : null
}

/**
 * The sanitizer takes `C:` for the scheme of an address and drops the link, so a file travels
 * through it as a fragment.
 */
const prefix = '#file='
export const seal = (href: string) => (fileLink(href) ? prefix + encodeURIComponent(href) : href)
export const unseal = (href: string) =>
  href.startsWith(prefix) ? decode(href.slice(prefix.length)) : href
