/** Runs the Antares engines in their own process. The parent sends { id, channel, args } and gets { id, result }. */
import connection from '../../../vendor/antares/src/main/ipc-handlers/connection'
import database from '../../../vendor/antares/src/main/ipc-handlers/database'
import functions from '../../../vendor/antares/src/main/ipc-handlers/functions'
import routines from '../../../vendor/antares/src/main/ipc-handlers/routines'
import schedulers from '../../../vendor/antares/src/main/ipc-handlers/schedulers'
import schema from '../../../vendor/antares/src/main/ipc-handlers/schema'
import sequences from '../../../vendor/antares/src/main/ipc-handlers/sequences'
import tables from '../../../vendor/antares/src/main/ipc-handlers/tables'
import tasks from '../../../vendor/antares/src/main/ipc-handlers/tasks'
import triggers from '../../../vendor/antares/src/main/ipc-handlers/triggers'
import users from '../../../vendor/antares/src/main/ipc-handlers/users'
import userTypes from '../../../vendor/antares/src/main/ipc-handlers/userTypes'
import views from '../../../vendor/antares/src/main/ipc-handlers/views'
import type { DatabaseClient } from '../../../vendor/antares/src/main/libs/db/core/contracts'
import { taskRegistry } from '../../../vendor/antares/src/main/libs/tasks/TaskRegistry'
import {
  onlyReads,
  summarizeStatements
} from '../../../vendor/antares/src/common/libs/sqlStatementSummary'
import { allowFile, emit, handlers, ipcMain, listeners } from './shims'

const connections: Record<string, DatabaseClient> = {}
taskRegistry.onChange((task) => emit('task-update', task))
taskRegistry.onRemove((id) => emit('task-removed', id))
tasks()
for (const register of [
  connection,
  tables,
  views,
  triggers,
  routines,
  functions,
  schedulers,
  database,
  schema,
  users,
  userTypes,
  sequences
])
  register(connections)

ipcMain.on('allow-file', (_event, path) => allowFile(path))
ipcMain.handle('inspect-sql', (_event, { client, query }) => ({
  status: 'success',
  response: { reads: onlyReads(query, client), statements: summarizeStatements(query, client) }
}))

process.on(
  'message',
  async ({ id, channel, args }: { id: number; channel: string; args: unknown[] }) => {
    const event = { senderFrame: null, sender: { send: emit } }
    if (listeners.has(channel)) return void listeners.get(channel)!(event, ...args)
    let result: unknown
    try {
      const handler = handlers.get(channel)
      if (!handler) throw Error('Unknown engine action: ' + channel)
      // Load once before Antares concurrently imports Faker and its CommonJS adapter on Node 22.
      if (channel.endsWith('-fake-rows') || channel === 'import-table-file') require('@faker-js/faker')
      result = await handler(event, ...args)
    } catch (error) {
      result = { status: 'error', response: (error as Error).message }
    }
    if (process.connected) process.send!({ id, result })
  }
)
process.on('disconnect', () => process.exit())
/** A driver that fails outside a request must not take the other connections down. */
process.on('uncaughtException', (error) =>
  emit('engine-error', { text: error.message, time: Date.now() })
)
process.on('unhandledRejection', (error) =>
  emit('engine-error', { text: String(error), time: Date.now() })
)
emit('ready', null)
