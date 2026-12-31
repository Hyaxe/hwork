export const basename = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path

export function age(time: number, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - time) / 60000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return minutes + 'm'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h'
  if (minutes < 43200) return Math.floor(minutes / 1440) + 'd'
  return Math.floor(minutes / 43200) + 'mo'
}

export function duration(ms: number) {
  const seconds = ms / 1000
  if (seconds < 10) return seconds.toFixed(1) + 's'
  if (seconds < 60) return Math.round(seconds) + 's'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + 'm ' + Math.round(seconds % 60) + 's'
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'
}

export const compact = (value: number) =>
  Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value)

export const until = (time: number, now = Date.now()) => {
  const minutes = Math.max(0, Math.ceil((time - now) / 60000))
  if (minutes < 60) return minutes + 'm'
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'
  return Math.floor(minutes / 1440) + 'd ' + Math.floor((minutes % 1440) / 60) + 'h'
}

/** Stable, quiet color per project, so a project is recognizable across the global list. */
export const hues = [25, 60, 95, 150, 190, 230, 265, 300, 340]

export function projectHue(name: string) {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hues[hash % hues.length]
}

export function initials(name: string) {
  const words = name.split(/[\s\-_.]+/).filter(Boolean)
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? words[0]?.[1] ?? '')).toUpperCase()
}

import names from '../../../electron/providers/names.json'
export const providerNames = names
export const providerMarks = names.map((name) => {
  const mark = name === 'Codex' ? 'openai' : name.toLowerCase()
  return (
    '/' +
    (['copilot', 'devin', 'droid', 'kimi', 'omp', 'acp registry'].includes(mark) ? 'acp' : mark) +
    '.png'
  )
})

const words: Record<string, string> = { gpt: 'GPT', glm: 'GLM' }
/** Catalogs often report only an id. "claude-opus-5-6" reads as "Opus 5.6". */
export function modelName(id: string) {
  const [name] = id.split('/').slice(-1)
  if (/\s/.test(name)) return name
  return name
    .replace(/^claude-(?=[a-z])/, '')
    .replace(/(\d)-(?=\d{1,2}(?:-|$))/g, '$1.')
    .split('-')
    .map((word) => words[word] ?? word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
    .replace(/^GPT (?=\d)/, 'GPT-')
}
