import { app } from '$lib/app/app.svelte'
import { databases, dismissed } from '../state.svelte'
import type { Session } from '../sessions.svelte'
export async function attempt(work: () => Promise<unknown>) {
  try {
    await work()
  } catch (error) {
    if (!dismissed(error)) app.error(error)
  }
}
export async function change(session: Session, schema: string, channel: string, args: unknown) {
  await attempt(async () => {
    await session.ask(channel, args)
    await session.read([schema])
  })
}

export function newQuery(connection: string, schema: string, sql = '') {
  const tab = databases.newQuery(connection, sql)
  if (tab) tab.schema = schema
}
