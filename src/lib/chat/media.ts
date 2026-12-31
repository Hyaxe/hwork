import { Marked, type Token, type Tokens } from 'marked'
import { seal } from '../files/link.ts'

export type Embed = { href: string; alt: string }
export type MediaType = 'image' | 'video' | 'audio'
export type Source = { type: MediaType } & ({ path: string } | { url: string })

const kinds: [MediaType, RegExp][] = [
  ['image', /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i],
  ['video', /\.(?:mp4|m4v|mov|webm)$/i],
  ['audio', /\.(?:mp3|m4a|wav|ogg|flac)$/i]
]
export const typeOf = (path: string) => kinds.find(([, pattern]) => pattern.test(path))?.[0]
/** Windows paths and paths with spaces, which plain Markdown would cut or lose backslashes from. */
const loose =
  /^!\[([^\]\n]*)\]\(\s*<?((?!https?:|data:)[^<>\n]*?\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg|mp4|m4v|mov|webm|mp3|m4a|wav|ogg|flac))>?(?:\s+"[^"\n]*")?\s*\)/i

/** A link to a file of this computer, with the same problems. */
const looseLink =
  /^\[((?:\\.|`[^`\n]*`|[^[\]\\`\n])+)\]\(\s*<?((?:[a-z]:[\\/]|file:)(?:[^()<>\n]|\([^()\n]*\))*?)>?(?:\s+"[^"\n]*")?\s*\)/i
const quote = (value: string) =>
  value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** Markdown the way models write it. */
export const markdown = new Marked({
  tokenizer: {
    link(source) {
      const file = looseLink.exec(source)
      if (file) {
        this.lexer.state.inLink = true
        const tokens = this.lexer.inlineTokens(file[1])
        this.lexer.state.inLink = false
        return {
          type: 'link',
          raw: file[0],
          href: file[2],
          title: null,
          text: file[1],
          tokens
        } as Tokens.Link
      }
      const match = loose.exec(source)
      if (!match) return false
      return {
        type: 'image',
        raw: match[0],
        href: match[2],
        title: null,
        text: match[1],
        tokens: []
      } as Tokens.Image
    }
  },
  renderer: {
    link({ href, tokens }) {
      const sealed = seal(href)
      if (sealed === href) return false
      return `<a href="${sealed}">${this.parser.parseInline(tokens)}</a>`
    },
    // Pictures are drawn by the interface. Inside lists and tables their place keeps a link.
    image({ href, text }) {
      return `<a href="${quote(seal(href))}">${quote(text || nameOf(href))}</a>`
    }
  }
})

export const nameOf = (href: string) =>
  href.startsWith('data:') ? 'Image' : href.split(/[?#]/)[0].split(/[/\\]/).pop() || href

/** What a picture, video or sound is and where it comes from, or null when it cannot be shown. */
export function sourceOf(href: string, base = ''): Source | null {
  if (/^data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,[a-z\d+/=\s]+$/i.test(href))
    return { type: 'image', url: href }
  if (/^https?:\/\//i.test(href)) return { type: typeOf(href.split(/[?#]/)[0]) ?? 'image', url: href }
  if (/^[a-z][a-z\d+.-]+:/i.test(href) && !/^file:/i.test(href)) return null
  const type = typeOf(href)
  // A network path would be opened just by showing the message.
  if (!type || /^(?:file:)?[/\\]{2}(?![/\\]|localhost\/)/i.test(href)) return null
  const rooted = /^(?:[a-z]:|[/\\~]|file:)/i.test(href)
  return { type, path: base && !rooted ? base + '/' + href : href }
}

/** Every picture inside a list, table or quote, in reading order. */
export function nested(token: Token): Embed[] {
  if (token.type === 'image') return [{ href: token.href, alt: token.text }]
  // A picture inside a link, such as a badge, stays a link.
  if (token.type === 'link' || token.type === 'code') return []
  const { tokens = [], items = [], header = [], rows = [] } = token as Tokens.Generic
  return [tokens, items, header, rows].flat(2).flatMap(nested)
}

/** Cuts a paragraph into runs of text and rows of pictures. */
export function split(paragraph: Tokens.Paragraph): (Token | Embed[])[] {
  const parts: (Token | Embed[])[] = []
  let words: Token[] = []
  const flush = () => {
    if (words.some((t) => t.type !== 'br' && t.raw.trim()))
      parts.push({ ...paragraph, tokens: words } as Token)
    words = []
  }
  for (const token of paragraph.tokens) {
    if (token.type !== 'image') {
      words.push(token)
      continue
    }
    flush()
    const row = parts.at(-1)
    const picture = { href: token.href, alt: token.text }
    if (Array.isArray(row)) row.push(picture)
    else parts.push([picture])
  }
  flush()
  return parts
}
