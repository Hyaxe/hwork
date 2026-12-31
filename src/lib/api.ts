import { createSubscriber } from 'svelte/reactivity'
import { writable } from 'svelte/store'

export type Module =
  | 'workspace'
  | 'providers'
  | 'grants'
  | 'ui'
  | 'databases'
  | 'servers'
  | 'git'
  | 'files'
  | 'terminal'
  | 'release'
export type Push = { event: string; [key: string]: any }
type Status = 'connecting' | 'open' | 'lost'
declare global {
  interface Window {
    hwork?: { desktop: true }
  }
}
const store = writable<Status>('connecting')
let status: Status = 'connecting'
const track = createSubscriber((update) => store.subscribe(update))
export const connection = {
  subscribe: store.subscribe,
  get state() {
    track()
    return status
  }
}
function setState(next: Status) {
  status = next
  store.set(next)
}
const handlers = new Set<(event: Push) => void>()
const pending = new Map<
  number,
  { resolve: (value: any) => void; reject: (e: Error) => void; body?: string }
>()
let socket: WebSocket | undefined
let serial = 0
let delay = 300
let retry: ReturnType<typeof setTimeout> | undefined
function connect() {
  if (socket || retry || typeof window === 'undefined') return
  const ws = (socket = new WebSocket('ws://' + location.host + '/ws'))
  ws.onopen = () => {
    delay = 300
    for (const entry of pending.values())
      if (entry.body) {
        ws.send(entry.body)
        delete entry.body
      }
    const reconnecting = status === 'lost'
    setState('open')
    if (reconnecting) for (const handle of handlers) handle({ event: 'connected' })
  }
  ws.onmessage = ({ data }) => {
    const frame = JSON.parse(data)
    if (frame.event) {
      for (const handle of handlers) handle(frame)
      return
    }
    const item = pending.get(frame.id)
    if (!item) return
    pending.delete(frame.id)
    if (frame.ok) item.resolve(frame.value)
    else item.reject(Object.assign(new Error(frame.error), { detail: frame.detail }))
  }
  ws.onclose = () => {
    socket = undefined
    for (const item of pending.values())
      item.reject(new Error('Connection lost. Check the result before retrying.'))
    pending.clear()
    retry = setTimeout(() => {
      retry = undefined
      connect()
    }, delay)
    delay = Math.min(delay * 2, 6000)
    setState('lost')
  }
}
export function listen(handler: (frame: Push) => void) {
  handlers.add(handler)
  connect()
  return () => {
    handlers.delete(handler)
  }
}
export async function call<T = any>(module: Module, action: string, payload: unknown = {}): Promise<T> {
  if (typeof window === 'undefined') throw Error('Open hwork in a browser.')
  connect()
  const id = ++serial
  const body = JSON.stringify({ id, module, action, payload })
  if (new Blob([body]).size > 6 * 1024 * 1024) throw Error('Request too large.')
  return new Promise<T>((resolve, reject) => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(body)
      pending.set(id, { resolve, reject })
    } else if (status === 'connecting') pending.set(id, { resolve, reject, body })
    else reject(new Error('Waiting for hwork to reconnect.'))
  })
}
if (typeof window !== 'undefined') connect()
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    clearTimeout(retry)
    if (socket) {
      socket.onclose = null
      socket.close()
    }
  })
