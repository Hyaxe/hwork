import { getContext, setContext } from 'svelte'
import { app } from '$lib/app/app.svelte'
import type { Chat } from './chat.svelte'

const key = Symbol('chat')
/** Makes everything below work on this chat instead of the one open in Threads. */
export const provideChat = (chat: Chat) => setContext(key, chat)
export const useChat = () => getContext<Chat | undefined>(key) ?? app
