const key = 'hwork.terminal.v1'
const limits = { min: 10, max: 24, normal: 13 }

/** Display choices shared by every terminal in the app. */
class TerminalPrefs {
  size = $state(limits.normal)
  copyOnSelect = $state(false)
  /** Colours addresses, amounts, links and words such as error in output that has no colours. */
  tint = $state(true)

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
      if (saved.size >= limits.min && saved.size <= limits.max) this.size = saved.size
      this.copyOnSelect = saved.copyOnSelect === true
      this.tint = saved.tint !== false
    } catch {
      return
    }
  }
  zoom(step: number) {
    this.size = step ? Math.min(limits.max, Math.max(limits.min, this.size + step)) : limits.normal
    this.#save()
  }
  toggleCopy() {
    this.copyOnSelect = !this.copyOnSelect
    this.#save()
  }
  toggleTint() {
    this.tint = !this.tint
    this.#save()
  }
  #save() {
    try {
      const { size, copyOnSelect, tint } = this
      localStorage.setItem(key, JSON.stringify({ size, copyOnSelect, tint }))
    } catch {
      return
    }
  }
}
export const prefs = new TerminalPrefs()
