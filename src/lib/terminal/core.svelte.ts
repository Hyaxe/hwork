import type { FitAddon } from '@xterm/addon-fit'
import type { SearchAddon } from '@xterm/addon-search'
import type { Terminal } from '@xterm/xterm'
import type { Question } from './asker.svelte'
import { prefs } from './prefs.svelte'
import { resolveTheme } from './theme'
import { Tint } from './tint'

const inputLimit = 32768
const resetModes = '\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[?25h\x1b[0m'

type Options = {
  send: (text: string) => Promise<unknown>
  resize: (cols: number, rows: number) => Promise<unknown>
  ask: (question: Question) => Promise<boolean>
  /** Enter was pressed while the session was over. */
  restart?: () => void
  /** A shortcut that belongs to the screen around the terminal. Returns true when it was used. */
  shortcut?: (event: KeyboardEvent) => boolean
  fail: (error: unknown) => void
}

/**
 * One terminal display. It outlives the component that shows it, so tabs, splits and areas
 * can move it around without losing scrollback.
 */
export class TerminalCore {
  live = $state(false)
  selected = $state(false)
  searching = $state(false)
  query = $state('')
  results = $state({ index: -1, count: 0 })
  /** Folder the shell reports through OSC 7 or a "user@host: folder" title. */
  folder = $state('')
  cols = 90
  rows = 28

  readonly element: HTMLDivElement
  readonly options: Options
  #term: Terminal | undefined
  #fit: FitAddon | undefined
  #search: SearchAddon | undefined
  #webgl: { dispose(): void } | undefined
  #host: HTMLElement | undefined
  #eager = false
  #observer: ResizeObserver | undefined
  #settling: ReturnType<typeof setTimeout> | undefined
  #loading: Promise<Terminal> | undefined
  #highlight: Record<string, string> | undefined
  #replaying = 0
  #tint = new Tint()
  #buffer = ''
  #pumping = false
  #sizeTimer: ReturnType<typeof setTimeout> | undefined
  #wrote: (() => void)[] = []
  #disposed = false

  constructor(options: Options) {
    this.options = options
    this.element = document.createElement('div')
    this.element.className = 'h-full w-full'
  }

  #load() {
    return (this.#loading ??= (async () => {
      const [{ Terminal }, { FitAddon }, { SearchAddon }, { WebLinksAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
        import('@xterm/addon-search'),
        import('@xterm/addon-web-links'),
        import('@xterm/xterm/css/xterm.css')
      ])
      const term = new Terminal({
        allowProposedApi: true,
        cols: this.cols,
        rows: this.rows,
        cursorBlink: true,
        cursorInactiveStyle: 'outline',
        fontSize: prefs.size,
        fontWeight: 350,
        fontWeightBold: 650,
        lineHeight: 1.06,
        scrollback: 10000,
        linkHandler: {
          activate: (_, uri) => void this.#openLink(uri, true)
        }
      })
      this.#fit = new FitAddon()
      this.#search = new SearchAddon()
      term.loadAddon(this.#fit)
      term.loadAddon(this.#search)
      term.loadAddon(new WebLinksAddon((_, uri) => void this.#openLink(uri, false)))
      this.#search.onDidChangeResults(({ resultIndex, resultCount }) => {
        this.results = { index: resultIndex, count: resultCount }
      })
      term.parser.registerOscHandler(52, () => true)
      term.parser.registerOscHandler(7, (data) => {
        try {
          this.folder = decodeURIComponent(new URL(data).pathname)
        } catch {
          return true
        }
        return true
      })
      term.onTitleChange((title) => {
        const folder = /^[^@\s:]+@[^:\s]+:\s*((?:~|\/).*)$/.exec(title)?.[1]
        if (folder) this.folder = folder
      })
      term.onData((text) => {
        if (!this.#replaying) this.send(text)
      })
      term.onResize(({ cols, rows }) => {
        this.cols = cols
        this.rows = rows
        clearTimeout(this.#sizeTimer)
        this.#sizeTimer = setTimeout(() => this.sync(), 80)
      })
      term.onSelectionChange(() => (this.selected = term.hasSelection()))
      term.attachCustomKeyEventHandler((event) => this.#key(event))
      this.#term = term
      return term
    })())
  }

  async mount(host: HTMLElement) {
    this.#host = host
    host.append(this.element)
    const term = await this.#load()
    if (this.#host !== host || this.#disposed) return
    const { match, matchActive, ...theme } = resolveTheme(host)
    this.#highlight = { match, matchActive }
    term.options.theme = theme
    term.options.fontFamily =
      getComputedStyle(host).getPropertyValue('--font-code').trim() || 'Consolas, monospace'
    if (!term.element) {
      // xterm measures one character when it opens, so the bundled font has to be there first.
      await document.fonts.load(prefs.size + 'px ' + term.options.fontFamily).catch(() => [])
      if (this.#host !== host || this.#disposed) return
      term.open(this.element)
      this.element.addEventListener('paste', (event) => this.#guardPaste(event), true)
      this.element.addEventListener('pointerup', () => prefs.copyOnSelect && void this.copy(true))
      this.element.addEventListener(
        'wheel',
        (event) => {
          if (!event.ctrlKey) return
          event.preventDefault()
          event.stopPropagation()
          prefs.zoom(event.deltaY < 0 ? 1 : -1)
        },
        { capture: true, passive: false }
      )
    }
    this.fit()
    void this.#accelerate(host)
    this.#observer?.disconnect()
    this.#observer = new ResizeObserver(() => {
      // Panels slide open. The shell hears about the final size, not about every frame.
      clearTimeout(this.#settling)
      this.#settling = setTimeout(() => this.fit(), 60)
    })
    this.#observer.observe(host)
    term.refresh(0, term.rows - 1)
    if (this.#eager) term.focus()
    this.#eager = false
  }

  /** Only displays on screen hold a WebGL context: browsers cap how many can exist. */
  async #accelerate(host: HTMLElement) {
    try {
      const { WebglAddon } = await import('@xterm/addon-webgl')
      if (this.#host !== host || this.#webgl || !this.#term) return
      const addon = new WebglAddon()
      addon.onContextLoss(() => {
        addon.dispose()
        if (this.#webgl === addon) this.#webgl = undefined
      })
      this.#term.loadAddon(addon)
      this.#webgl = addon
    } catch {
      this.#webgl = undefined
    }
  }

  unmount(host: HTMLElement) {
    if (this.#host !== host) return
    this.#host = undefined
    this.#eager = false
    clearTimeout(this.#settling)
    this.#observer?.disconnect()
    this.#webgl?.dispose()
    this.#webgl = undefined
    if (this.element.parentElement === host) this.element.remove()
  }

  dispose() {
    this.#disposed = true
    clearTimeout(this.#sizeTimer)
    clearTimeout(this.#settling)
    this.#observer?.disconnect()
    this.#webgl?.dispose()
    this.#webgl = undefined
    this.#term?.dispose()
    this.element.remove()
  }

  fit() {
    const host = this.#host
    if (!host?.clientWidth || !host.clientHeight || !this.#term) return
    if (this.#term.options.fontSize !== prefs.size) this.#term.options.fontSize = prefs.size
    this.#fit?.fit()
  }
  /** Tells the shell how large the display is. */
  sync() {
    if (this.live && this.cols > 1 && this.rows > 1)
      void this.options.resize(Math.min(this.cols, 500), Math.min(this.rows, 240)).catch(() => {})
  }
  /** Works at any time: a terminal that is not on screen yet takes the focus once it is. */
  focus() {
    if (this.#host && this.#term?.element) this.#term.focus()
    else this.#eager = true
  }

  /** Replayed output must not answer terminal queries a second time. */
  async replay(output: string, reset: boolean) {
    const term = await this.#load()
    this.#replaying++
    if (reset) {
      term.reset()
      this.#tint.reset()
    }
    await new Promise<void>((resolve) => term.write(this.#tint.write(output, prefs.tint), resolve))
    this.#replaying--
  }
  write(data: string) {
    void this.#load().then((term) =>
      term.write(this.#tint.write(data, prefs.tint), () => {
        for (const done of this.#wrote.splice(0)) done()
      })
    )
  }
  /** Leaves the last screen readable and undoes modes an interrupted program left behind. */
  end(note = '') {
    this.live = false
    this.#buffer = ''
    const full = this.#term?.buffer.active.type === 'alternate'
    void this.replay(
      (full ? '\x1b[?1049l' : '') + resetModes + (note ? '\r\n\x1b[90m' + note + '\x1b[0m\r\n' : ''),
      false
    )
  }

  send(text: string) {
    if (!this.live) return
    this.#buffer += text
    if (!this.#pumping) void this.#pump()
  }
  async #pump() {
    this.#pumping = true
    try {
      while (this.#buffer && this.live) {
        let end = Math.min(inputLimit, this.#buffer.length)
        if (end < this.#buffer.length && /[\ud800-\udbff]/.test(this.#buffer[end - 1])) end--
        const part = this.#buffer.slice(0, end)
        this.#buffer = this.#buffer.slice(end)
        await this.options.send(part)
      }
    } catch (error) {
      this.#buffer = ''
      this.options.fail(error)
    } finally {
      this.#pumping = false
    }
  }

  /** Resolves once the shell has printed its prompt and gone quiet. */
  async settled() {
    const term = await this.#load()
    const quiet = () =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(true), 180)
        this.#wrote.push(() => {
          clearTimeout(timer)
          resolve(false)
        })
      })
    const line = () =>
      term.buffer.active
        .getLine(term.buffer.active.baseY + term.buffer.active.cursorY)
        ?.translateToString(true)
    for (let tries = 0; tries < 25; tries++) if ((await quiet()) && line()) return
  }

  /** Types a command and leaves Enter to the user. */
  async type(command: string) {
    const term = await this.#load()
    const text = command
      .replace(/\r\n?/g, '\n')
      .replace(/[^\P{Cc}\n\t]/gu, '')
      .replace(/^\n+|\s+$/g, '')
    if (!text) return
    if (text.includes('\n') && !term.modes.bracketedPasteMode && !(await this.#confirmLines(text)))
      return
    term.paste(term.modes.bracketedPasteMode ? text : text.replace(/\t/g, ' '))
    this.focus()
  }

  #confirmLines(text: string) {
    const lines = text.trimEnd().split('\n').length
    return this.options.ask({
      title: `Paste ${lines} ${lines === 1 ? 'line' : 'lines'}?`,
      detail: 'Every line break runs the line before it.',
      code: text.length > 2000 ? text.slice(0, 2000) + '\n…' : text,
      confirm: 'Paste'
    })
  }
  async #paste(text: string) {
    const term = await this.#load()
    if (!text || !this.live) return
    if (/[\r\n]/.test(text) && !(await this.#confirmLines(text.replace(/\r\n?/g, '\n'))))
      return this.focus()
    term.paste(text)
    this.focus()
  }
  #guardPaste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData('text/plain') ?? ''
    if (!/[\r\n]/.test(text)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    void this.#paste(text)
  }
  async paste() {
    try {
      await this.#paste(await navigator.clipboard.readText())
    } catch {
      this.options.fail(new Error('The browser blocked the clipboard. Press Ctrl+Shift+V instead.'))
    }
  }
  async copy(quiet = false) {
    const text = this.#term?.getSelection()
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      if (!quiet) this.options.fail(new Error('The browser blocked the clipboard.'))
    }
  }
  selectAll() {
    this.#term?.selectAll()
  }
  clear() {
    this.#term?.clear()
  }
  /** The selection, or what is on screen when nothing is selected. */
  excerpt() {
    const term = this.#term
    if (!term) return ''
    if (term.hasSelection()) return term.getSelection().replace(/\r\n/g, '\n').replace(/\s+$/, '')
    const buffer = term.buffer.active
    let text = ''
    for (let row = 0; row < term.rows; row++) {
      const line = buffer.getLine(buffer.viewportY + row)
      if (line) text += (row && !line.isWrapped ? '\n' : '') + line.translateToString(true)
    }
    return text.trim()
  }
  /** True when a full-screen program wants the mouse for itself. */
  get mouse() {
    return !!this.#term && this.#term.modes.mouseTrackingMode !== 'none'
  }

  find(back = false, incremental = false) {
    if (!this.#search || !this.#highlight) return
    if (!this.query) {
      this.#search.clearDecorations()
      this.#term?.clearSelection()
      this.results = { index: -1, count: 0 }
      return
    }
    const options = {
      incremental,
      decorations: {
        matchBackground: this.#highlight.match,
        matchOverviewRuler: this.#highlight.match,
        activeMatchBackground: this.#highlight.matchActive,
        activeMatchColorOverviewRuler: this.#highlight.matchActive
      }
    }
    if (back) this.#search.findPrevious(this.query, options)
    else this.#search.findNext(this.query, options)
  }
  closeSearch() {
    this.searching = false
    this.#search?.clearDecorations()
    this.results = { index: -1, count: 0 }
    this.focus()
  }

  async #openLink(uri: string, hidden: boolean) {
    if (!/^https?:\/\//i.test(uri)) return
    // An escape-sequence link can show different text from where it leads.
    if (
      hidden &&
      !(await this.options.ask({ title: 'Open this link?', code: uri, confirm: 'Open link' }))
    )
      return
    window.open(uri, '_blank', 'noopener,noreferrer')
  }

  #key(event: KeyboardEvent) {
    if (event.type !== 'keydown') return !(event.ctrlKey && event.shiftKey)
    const take = (run: () => void) => {
      event.preventDefault()
      event.stopPropagation()
      run()
      return false
    }
    if (this.options.shortcut?.(event)) return take(() => {})
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.shiftKey) {
        if (event.code === 'KeyC') return take(() => void this.copy())
        if (event.code === 'KeyF') return take(() => (this.searching = true))
        // The browser turns this into a paste event, which needs no clipboard permission.
        if (event.code === 'KeyV') return (event.stopPropagation(), false)
      }
      if (event.key === '=' || event.key === '+') return take(() => prefs.zoom(1))
      if (event.key === '-') return take(() => prefs.zoom(-1))
      // The app switches areas with these. A shell has no use for them.
      if (/^[123]$/.test(event.key)) return false
      if (event.key === '0') return take(() => prefs.zoom(0))
      // Other Ctrl+Shift keys mean nothing to a shell, so the app may use them.
      if (event.shiftKey && event.code.startsWith('Key')) return false
    }
    if (!this.live) {
      if (event.key === 'Enter' && this.options.restart) return take(this.options.restart)
      return false
    }
    event.stopPropagation()
    return true
  }
}
