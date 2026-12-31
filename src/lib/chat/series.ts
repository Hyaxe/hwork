export type Series = {
  type: 'bar' | 'line' | 'area'
  title: string
  subtitle?: string
  labels: string[]
  values: number[]
}
export function parseSeries(raw: string): Series | null {
  if (raw.length > 16000) return null
  try {
    const data = JSON.parse(raw)
    if (
      !data ||
      !['bar', 'line', 'area'].includes(data.type) ||
      typeof data.title !== 'string' ||
      !data.title.trim() ||
      data.title.length > 120
    )
      return null
    if (
      data.subtitle !== undefined &&
      (typeof data.subtitle !== 'string' || data.subtitle.length > 150)
    )
      return null
    if (
      !Array.isArray(data.labels) ||
      !Array.isArray(data.values) ||
      data.labels.length !== data.values.length ||
      data.labels.length < 2 ||
      data.labels.length > 100
    )
      return null
    if (
      !data.labels.every((v: unknown) => typeof v === 'string' && v.length <= 64) ||
      !data.values.every(
        (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e12
      )
    )
      return null
    return data
  } catch {
    return null
  }
}
