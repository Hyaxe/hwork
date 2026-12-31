export type Tone = 'bad' | 'warn' | 'good' | 'info' | 'number' | 'link'
export type Mark = { from: number; to: number; tone: Tone }

const words = (list: string) => `(?<![\\w./\\\\-])(?:${list})(?![\\w/\\\\-]|\\.\\w)`
const pattern = new RegExp(
  [
    `(?<link>\\bhttps?://[^\\s'"<>\`]*[^\\s'"<>\`.,;:!?)\\]}])`,
    `(?<bad>${words('errors?|err|failed|failures?|fails?|fatal|critical|denied|refused|rejected|panic|invalid|unreachable|not found|no such file or directory|cannot|killed|dead|inactive|exception|traceback|unhealthy')})`,
    `(?<warn>${words('warn(?:ings?)?|not (?:enabled|active|running|connected|ready)|deprecated|time(?:d )?out|pending|stopped|disabled|restart required|degraded|skipped|retrying')})`,
    `(?<good>${words('ok|success(?:ful(?:ly)?)?|succeeded|enabled|active|running|started|connected|completed?|passed|ready|online|accepted|healthy')})`,
    `(?<info>${words('info(?:rmation)?|notice|debug|last login|welcome to')})`,
    // Dates, addresses and amounts. Digits inside names such as ip-10-0-0-1 or v2 stay plain.
    `(?<number>(?<![\\w./:-])(?:\\d{4}-\\d\\d-\\d\\d(?:T[\\d:.]+(?:Z|[+-]\\d\\d:?\\d\\d)?)?|\\d+(?:[.:,]\\d+)*(?:/\\d+)?(?:%|\\s?(?:[KMGT]i?B|[mµn]?s)\\b|[KMGT]\\b)?)(?![\\w/-]|[.:]\\w))`
  ].join('|'),
  'gi'
)

/** Parts of a line of plain text worth a colour. */
export function marks(text: string): Mark[] {
  const found: Mark[] = []
  for (const match of text.matchAll(pattern))
    for (const tone in match.groups)
      if (match.groups[tone] !== undefined)
        found.push({ from: match.index, to: match.index + match[0].length, tone: tone as Tone })
  return found
}

const codes: Record<Tone, [string, string]> = {
  bad: ['31', '39'],
  warn: ['33', '39'],
  good: ['32', '39'],
  info: ['36', '39'],
  number: ['35', '39'],
  link: ['4;34', '24;39']
}
const word = /[\w./:@%-]/

/**
 * Colours output that arrives without any, the way MobaXterm does. It only inserts colour changes
 * around text in the default colour, so programs that style themselves and full-screen programs
 * look exactly as they intend. Escape sequences can be split over any number of writes.
 */
export class Tint {
  #state: 'text' | 'escape' | 'csi' | 'string' | 'charset' = 'text'
  #sequence = ''
  #styled = { colour: false, inverse: false, underline: false }
  #saved = { colour: false, inverse: false, underline: false }
  #full = false
  /** Last character on the line so far, to leave words that continue from the previous write alone. */
  #before = ''

  reset() {
    this.#state = 'text'
    this.#sequence = ''
    this.#styled = { colour: false, inverse: false, underline: false }
    this.#saved = { ...this.#styled }
    this.#full = false
    this.#before = ''
  }

  /** Follows the styles in `data` and returns it with colours added when `on`. */
  write(data: string, on = true) {
    let out = ''
    let run = ''
    const flush = (last: boolean) => {
      if (run) out += on ? this.#colour(run, last) : run
      if (run) this.#before = run[run.length - 1]
      run = ''
    }
    for (const char of data) {
      if (this.#state === 'text') {
        if (char === '\x1b') {
          flush(false)
          this.#state = 'escape'
          this.#sequence = ''
          out += char
        } else run += char
        continue
      }
      out += char
      if (this.#state === 'escape') {
        if (char === '[') this.#state = 'csi'
        else if (/[\]PX^_]/.test(char)) this.#state = 'string'
        else if (/[ #%()*+\-./]/.test(char)) this.#state = 'charset'
        else {
          if (char === '7') this.#saved = { ...this.#styled }
          else if (char === '8') this.#styled = { ...this.#saved }
          else if (char === 'c') this.reset()
          this.#state = 'text'
        }
      } else if (this.#state === 'charset') this.#state = 'text'
      else if (this.#state === 'string') {
        if (char === '\x07') this.#state = 'text'
        else if (char === '\x1b') this.#state = 'escape'
      } else if (char >= '@' && char <= '~') {
        this.#control(this.#sequence, char)
        this.#state = 'text'
      } else this.#sequence += char
    }
    flush(true)
    return out
  }

  #control(params: string, final: string) {
    // A jump of the cursor starts a new word. A style change in the middle of one does not.
    if (final !== 'm') this.#before = ''
    if ((final === 'h' || final === 'l') && /^\?(?:.*;)?(?:47|1047|1049)(?:;|$)/.test(params))
      this.#full = final === 'h'
    if (final !== 'm' || /^[<=>?]/.test(params)) return
    const list = params.split(';')
    for (let i = 0; i < list.length; i++) {
      const code = parseInt(list[i] || '0')
      const style = this.#styled
      if (code === 0) this.#styled = { colour: false, inverse: false, underline: false }
      else if (code === 4) style.underline = list[i] !== '4:0'
      else if (code === 24) style.underline = false
      else if (code === 7) style.inverse = true
      else if (code === 27) style.inverse = false
      else if (code === 39) style.colour = false
      else if ((code >= 30 && code <= 38) || (code >= 90 && code <= 97)) style.colour = true
      if ((code === 38 || code === 48 || code === 58) && !list[i].includes(':'))
        i += list[i + 1] === '5' ? 2 : list[i + 1] === '2' ? 4 : 0
    }
  }

  #colour(text: string, last: boolean) {
    const { colour, inverse, underline } = this.#styled
    if (colour || inverse || underline || this.#full) return text
    let out = ''
    let at = 0
    for (const { from, to, tone } of marks(text)) {
      // A word cut by the edge of this write may be a different one once the rest arrives.
      if (from === 0 && word.test(this.#before)) continue
      if (last && to === text.length) continue
      const [start, end] = codes[tone]
      out += text.slice(at, from) + `\x1b[${start}m` + text.slice(from, to) + `\x1b[${end}m`
      at = to
    }
    return out + text.slice(at)
  }
}
