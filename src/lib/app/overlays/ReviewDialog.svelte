<script lang="ts">
  import { onMount } from 'svelte'
  import { Button, Dialog, Skeleton, Textarea } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import Markdown from '$lib/chat/Markdown.svelte'
  import { tutor } from '$lib/chat/tutor.svelte'
  import { app } from '../app.svelte'
  import type { Card } from '../types'

  let cards = $state<Card[]>()
  let index = $state(0)
  let shown = $state(false)
  let words = $state('')
  let busy = $state(false)
  const card = $derived(cards?.[index])
  const close = () => (app.reviewing = false)

  onMount(async () => {
    try {
      cards = await call<Card[]>('workspace', 'review', { op: 'list' })
    } catch (error) {
      app.error(error)
      close()
    }
  })
  async function answer(op: 'known' | 'again' | 'remove') {
    if (!card || busy) return
    busy = true
    try {
      app.review = await call<number>('workspace', 'review', { op, card: card.id })
      index++
      shown = false
      words = ''
    } catch (error) {
      app.error(error)
    } finally {
      busy = false
    }
  }
  async function explain() {
    if (!card) return
    const { id, thread } = card
    close()
    await app.open(thread, false)
    if (app.selected === thread) await tutor.ask({ card: id })
  }
</script>

<Dialog
  title="Review"
  description={card
    ? index + 1 + ' of ' + cards!.length + (card.title ? ' · ' + card.title : '')
    : undefined}
  {close}
  class="w-[min(560px,calc(100vw-32px))]"
>
  {#if !cards}<Skeleton class="h-24 w-full" />
  {:else if !card}
    <p in:fade class="py-3 text-sm">Done for now. What you did not know comes back tomorrow.</p>
  {:else}
    {#key card.id}
      <div in:fade class="[overflow-wrap:anywhere]">
        <p class="text-sm font-medium">{card.question}</p>
        <Textarea
          rows={3}
          class="mt-3 resize-none"
          data-autofocus
          aria-label="Your answer"
          placeholder="Say it in your own words. Nobody grades this."
          bind:value={words}
        />
        {#if shown}<div transition:slide class="mt-3 border-t pt-3 text-sm">
            <Markdown text={card.answer} />
          </div>{/if}
      </div>
    {/key}
  {/if}
  {#snippet footer()}
    {#if !card}<Button onclick={close}>Close</Button>
    {:else if !shown}
      <Button variant="ghost" disabled={busy} onclick={() => answer('remove')}>Stop asking this</Button>
      <Button onclick={() => (shown = true)}>Show the answer</Button>
    {:else}
      <Button variant="ghost" disabled={busy} onclick={explain}>Explain it to me</Button>
      <Button variant="secondary" disabled={busy} onclick={() => answer('again')}>Not yet</Button>
      <Button disabled={busy} onclick={() => answer('known')}>I knew it</Button>
    {/if}
  {/snippet}
</Dialog>
