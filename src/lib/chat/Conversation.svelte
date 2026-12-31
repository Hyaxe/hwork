<script lang="ts">
  import { tick, untrack, type Snippet } from 'svelte'
  import Down from '@lucide/svelte/icons/arrow-down'
  import { app } from '$lib/app/app.svelte'
  import { Button } from '$lib/ui'
  import { pop } from '$lib/ui/motion'
  import Composer from './Composer.svelte'
  import Subagents from './Subagents.svelte'
  import TurnView from './TurnView.svelte'
  import { useChat } from './context'

  let {
    branch = '',
    narrow = false,
    below,
    intro
  }: {
    branch?: string
    /** Beside something else, where every pixel of width counts. */
    narrow?: boolean
    /** Replaces the row under the composer. */
    below?: Snippet
    /** Shown while nothing was said. */
    intro?: Snippet
  } = $props()

  const chat = useChat()
  const thread = $derived(chat.thread!)
  const turns = $derived(thread.history.filter((t) => !t.task))
  const gutter = $derived(narrow ? 'px-3' : 'px-6')
  let scroller = $state<HTMLElement>()
  let stuck = $state(true)
  let dock = $state(0)
  let height = $state(0)
  const pulse = $derived(
    turns.length +
      ':' +
      (turns.at(-1)?.items.length ?? 0) +
      ':' +
      JSON.stringify(turns.at(-1)?.items.at(-1) ?? '').length
  )

  $effect(() => {
    void [pulse, dock, height]
    if (stuck && scroller) scroller.scrollTop = scroller.scrollHeight
  })
  $effect(() => {
    void chat.selected
    stuck = true
  })
  $effect(() => {
    if (!chat.latest) return
    stuck = true
    untrack(() => scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' }))
  })
  async function older() {
    const height = scroller!.scrollHeight
    await chat.reload({ anchor: thread.history[0].id, direction: 'older' })
    await tick()
    scroller!.scrollTop += scroller!.scrollHeight - height
  }
</script>

<div
  bind:this={scroller}
  bind:clientHeight={height}
  class="min-h-0 grow overflow-y-auto [scrollbar-gutter:stable_both-edges]"
  onloadcapture={() => {
    // Pictures take their height only once they load.
    if (stuck && scroller) scroller.scrollTop = scroller.scrollHeight
  }}
  onscroll={(e) => {
    const el = e.currentTarget
    stuck = el.scrollHeight - el.scrollTop - el.clientHeight < 40
  }}
>
  {#key thread.id}
    {#if !turns.length && intro}{@render intro()}{/if}
    <div class="arrive mx-auto w-full max-w-(--chat-width) pt-6 pb-8 {gutter}">
      {#if thread.older}<div class="mb-6 text-center">
          <Button variant="ghost" size="sm" onclick={older}>Load earlier messages</Button>
        </div>{/if}
      {#each turns as turn, i (turn.id)}<TurnView {turn} last={i === turns.length - 1} />{/each}
    </div>
  {/key}
</div>
<div bind:clientHeight={dock} class="relative shrink-0 {gutter}">
  <div
    class="pointer-events-none absolute inset-x-0 -top-6 h-6 bg-linear-to-t from-background to-transparent"
  ></div>
  {#if !stuck}
    <div transition:pop class="absolute -top-11 left-1/2 z-10 -translate-x-1/2">
      <Button
        variant="secondary"
        size="icon"
        class="surface-float rounded-full"
        aria-label="Jump to latest"
        onclick={() => {
          stuck = true
          scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
        }}><Down /></Button
      >
    </div>
  {/if}
  <div class="mx-auto w-full max-w-(--chat-width)">
    {#if chat === app}<Subagents />{/if}
    {#key thread.id}<Composer {branch} {below} />{/key}
  </div>
</div>
