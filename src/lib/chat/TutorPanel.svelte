<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import Learn from '@lucide/svelte/icons/graduation-cap'
  import { listen } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { Button, Empty, Spinner } from '$lib/ui'
  import Conversation from './Conversation.svelte'
  import { provideChat } from './context'
  import { tutor } from './tutor.svelte'

  provideChat(tutor)
  let pane = $state(0)
  const id = $derived(app.thread?.tutor ?? '')

  onMount(() => {
    const stop = listen((frame: any) => tutor.update(frame))
    return () => {
      stop()
      tutor.leave()
    }
  })
  $effect(() => {
    const next = id
    untrack(() => {
      if (!next) tutor.leave()
      else if (next !== tutor.selected) void tutor.open(next, false)
    })
  })
</script>

{#snippet below()}<span class="px-1.5 text-faint">Reads the project and changes nothing</span>{/snippet}
{#snippet intro()}
  <p class="px-5 pt-10 text-center text-sm text-balance text-muted-foreground">
    Ask about the code or about a decision. It explains what each option costs and leaves the choice to
    you.
  </p>
{/snippet}

<section
  bind:clientHeight={pane}
  style:--pane="{pane}px"
  class="flex min-h-0 grow flex-col"
  aria-label="Tutor"
>
  {#if !id}
    <Empty
      icon={Learn}
      title="A tutor for this thread"
      text="It knows this project and what you are talking about here, and explains it without deciding for you."
    >
      <Button size="sm" onclick={() => tutor.ask()}>Open tutor</Button>
    </Empty>
  {:else if tutor.thread}<Conversation narrow {below} {intro} />
  {:else}<div class="m-auto"><Spinner class="size-5" /></div>{/if}
</section>
