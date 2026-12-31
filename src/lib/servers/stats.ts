import type { Usage } from './types'

/** When a share of something finite deserves attention. */
export const level = (percent: number) => (percent >= 95 ? 'full' : percent >= 80 ? 'high' : 'calm')
export const share = ({ used, total }: Usage) => (total ? (used / total) * 100 : 0)

/** Bytes per second as the bits per second that network plans are sold in. */
export function speed(rate: number | null) {
  if (rate === null) return '–'
  let value = (rate * 8) / 1000
  const units = ['kb/s', 'Mb/s', 'Gb/s']
  let unit = 0
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return (unit && value < 100 ? value.toFixed(1) : Math.round(value)) + ' ' + units[unit]
}

export function uptime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + ' min'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + ' h ' + (minutes % 60) + ' min'
  const days = Math.floor(hours / 24)
  return days + (days === 1 ? ' day' : ' days')
}
