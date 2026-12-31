import {
  actionIds,
  keyLabel,
  keysFor,
  matchShortcut,
  readBindings,
  type Action,
  type Bindings
} from './shortcuts'

type Font = { label: string; css: string }
export const uiFonts: Record<string, Font> = {
  geist: { label: 'Geist', css: "'Geist Variable', 'Segoe UI', system-ui, sans-serif" },
  segoe: { label: 'Segoe UI', css: "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif" },
  aptos: { label: 'Aptos', css: "Aptos, 'Segoe UI', sans-serif" },
  verdana: { label: 'Verdana', css: 'Verdana, sans-serif' }
}
const mono = ', Consolas, ui-monospace, monospace'
export const codeFonts: Record<string, Font> = {
  jetbrains: { label: 'JetBrains Mono', css: "'JetBrains Mono Variable'" + mono },
  cascadia: { label: 'Cascadia Code', css: "'Cascadia Code', 'Cascadia Mono'" + mono },
  cascadiaMono: { label: 'Cascadia Mono', css: "'Cascadia Mono'" + mono },
  consolas: { label: 'Consolas', css: 'Consolas, ui-monospace, monospace' },
  fira: { label: 'Fira Code', css: "'Fira Code'" + mono },
  plex: { label: 'IBM Plex Mono', css: "'IBM Plex Mono'" + mono },
  source: { label: 'Source Code Pro', css: "'Source Code Pro'" + mono },
  courier: { label: 'Courier New', css: "'Courier New'" + mono }
}
/** Tailwind derives every gap and control height from --spacing. */
export const densities = { compact: 3.6, comfortable: 4, spacious: 4.4 }

export const ranges = {
  uiSize: { min: 12, max: 16, step: 0.5 },
  chatSize: { min: 13, max: 20, step: 0.5 },
  codeSize: { min: 11, max: 17, step: 0.5 },
  chatWidth: { min: 600, max: 1200, step: 40 }
}

export type SendKey = 'enter' | 'mod-enter' | 'mod-enter-multiline'
const defaults = {
  uiFont: 'geist',
  codeFont: 'jetbrains',
  uiSize: 13.5,
  chatSize: 15.5,
  codeSize: 12.5,
  chatWidth: 760,
  density: 'comfortable' as keyof typeof densities,
  sendKey: 'enter' as SendKey,
  notifications: false,
  diffMode: 'unified' as 'unified' | 'split',
  diffWrap: true,
  changesTree: false,
  bindings: {} as Bindings
}
export type Values = typeof defaults
const storageKey = 'hwork.preferences.v2'
const look = ['uiFont', 'codeFont', 'uiSize', 'chatSize', 'codeSize', 'chatWidth', 'density'] as const

function read(): Values {
  const values: Values = { ...defaults, bindings: {} }
  let saved: Record<string, unknown> = {}
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {}
  } catch {
    return values
  }
  // Older profiles stored the previous defaults together with any choice. Those follow the new ones.
  if (saved.uiFont === 'inter')
    for (const [key, old] of Object.entries({ codeFont: 'cascadia', uiSize: 13, chatSize: 15 }))
      if (saved[key] === old) delete saved[key]
  if (typeof saved.uiFont === 'string' && Object.hasOwn(uiFonts, saved.uiFont))
    values.uiFont = saved.uiFont
  if (typeof saved.codeFont === 'string' && Object.hasOwn(codeFonts, saved.codeFont))
    values.codeFont = saved.codeFont
  for (const key of Object.keys(ranges) as (keyof typeof ranges)[]) {
    const value = saved[key]
    if (typeof value === 'number' && value >= ranges[key].min && value <= ranges[key].max)
      values[key] = value
  }
  if (typeof saved.density === 'string' && Object.hasOwn(densities, saved.density))
    values.density = saved.density as Values['density']
  if (['enter', 'mod-enter', 'mod-enter-multiline'].includes(saved.sendKey as string))
    values.sendKey = saved.sendKey as SendKey
  if (saved.diffMode === 'split') values.diffMode = 'split'
  for (const key of ['notifications', 'diffWrap', 'changesTree'] as const)
    if (typeof saved[key] === 'boolean') values[key] = saved[key]
  values.bindings = readBindings(saved.bindings)
  return values
}

/** Choices kept in this browser. Everything visual is applied as CSS variables from app.css. */
class Preferences {
  values = $state<Values>({ ...defaults, bindings: {} })
  lookChanged = $derived(look.some((key) => this.values[key] !== defaults[key]))

  /** Called once by the shell, before the first paint of the app. */
  apply() {
    this.values = read()
    this.#paint()
    window.addEventListener('storage', (event) => {
      if (event.key !== storageKey) return
      this.values = read()
      this.#paint()
    })
  }

  set(patch: Partial<Values>) {
    Object.assign(this.values, patch)
    this.#paint()
    try {
      localStorage.setItem(storageKey, JSON.stringify(this.values))
    } catch {
      return
    }
  }

  resetLook() {
    this.set(Object.fromEntries(look.map((key) => [key, defaults[key]])))
  }

  #paint() {
    const { values } = this
    const root = document.documentElement.style
    root.setProperty('--font-ui', uiFonts[values.uiFont].css)
    root.setProperty('--font-code', codeFonts[values.codeFont].css)
    root.setProperty('--ui-size', values.uiSize + 'px')
    root.setProperty('--chat-size', values.chatSize + 'px')
    root.setProperty('--code-size', values.codeSize + 'px')
    root.setProperty('--chat-width', values.chatWidth + 'px')
    root.setProperty('--spacing', densities[values.density] + 'px')
  }

  /** The workspace action bound to a key press. */
  action(event: KeyboardEvent): Action | undefined {
    return matchShortcut(event, this.values.bindings)
  }
  /** Label for tooltips, such as "Ctrl K". Empty when the action has no key. */
  keys(action: Action) {
    const [first] = keysFor(action, this.values.bindings)
    return first ? keyLabel(first) : ''
  }
  /** True when this press should send the message instead of adding a line. */
  sends(event: KeyboardEvent, multiline: boolean) {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return false
    const mod = event.ctrlKey || event.metaKey
    const { sendKey } = this.values
    if (sendKey === 'enter') return true
    return mod || (sendKey === 'mod-enter-multiline' && !multiline)
  }
}

export const preferences = new Preferences()
export { actionIds, type Action }
