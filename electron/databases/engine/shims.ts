/** Stands in for the parts of Electron that the Antares sources import. The engine runs in a plain Node process. */
import fs from 'node:fs'
import os from 'node:os'

type Listener = (event: unknown, ...args: any[]) => unknown

export const handlers = new Map<string, Listener>()
export const listeners = new Map<string, Listener>()
export const ipcMain = {
  handle: (channel: string, listener: Listener) => void handlers.set(channel, listener),
  on: (channel: string, listener: Listener) => void listeners.set(channel, listener)
}
export const emit = (event: string, data: unknown) => {
  if (process.connected) process.send!({ event, data })
}
export const app = { getPath: () => os.tmpdir() }
/** Confirmations belong to the hwork window, which asks before it calls. */
export const dialog = { showMessageBox: async () => ({ response: 1 }) }

export type LoggerLevel = 'query' | 'error'
export const ipcLogger = (entry: { content: string; cUid: string; level: LoggerLevel }) =>
  emit(entry.level === 'query' ? 'query-log' : 'engine-error', {
    uid: entry.cUid,
    text: String(entry.content).slice(0, 20000),
    time: Date.now()
  })
/** Requests come only from the parent process. */
export const validateSender = () => true

const log = {
  error: (message: unknown) =>
    emit('engine-error', { text: String(message).slice(0, 2000), time: Date.now() }),
  transports: { file: {} as Record<string, unknown>, console: null as unknown },
  errorHandler: { startCatching() {} }
}
export const transports = log.transports
export const errorHandler = log.errorHandler
export const error = log.error
export default log

/** Files the user chose in a hwork dialog. A cell cannot name any other file to load. */
const picked = new Set<string>()
export const allowFile = (path: string) => void picked.add(path)
export function readPicked(path: string) {
  if (!picked.has(path)) throw Error('Choose the file with Browse.')
  return fs.readFileSync(path)
}
