import type { Session } from '../sessions.svelte'
import { dismissed } from '../state.svelte'
export type Props = { session: Session; schema: string; close: () => void }
export const options = (items: readonly string[]) => items.map((value) => ({ value, label: value }))
export const words = (v: string) =>
  v
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('-', ' ')
    .replace(/^./, (c) => c.toUpperCase())
export const message = (e: unknown) => (dismissed(e) ? '' : e instanceof Error ? e.message : String(e))
export const task = () => crypto.randomUUID()
export const print = (v: unknown) =>
  JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? String(x) : x), 2)
