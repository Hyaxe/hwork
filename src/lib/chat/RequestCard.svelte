<script lang="ts">
  import Shield from '@lucide/svelte/icons/shield-question-mark'
  import Learn from '@lucide/svelte/icons/graduation-cap'
  import Question from '@lucide/svelte/icons/message-circle-question-mark'
  import { Button, Input, Kbd } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import type { Request } from '$lib/app/types'
  import { useChat } from './context'
  import { tutor } from './tutor.svelte'
  import { approval } from './approval'
  import EditCard from './EditCard.svelte'
  import Highlight from './Highlight.svelte'

  let { request, count }: { request: Request; count: number } = $props()
  const chat = useChat()
  let sending = $state(false)
  let answers = $state<Record<string, string[]>>({})
  let other = $state<Record<string, string>>({})
  let index = $state(0)
  /** Learn mode: why each answer was chosen. */
  let reasons = $state<Record<string, string>>({})
  const question = $derived(request.questions?.[index])
  const environment = $derived(
    app.resources.find((r) => r.kind === request.resource?.kind && r.id === request.resource?.id)
      ?.environment
  )

  const view = $derived(approval(request))
  const limit = 'max-h-[calc(var(--pane,100dvh)*0.42)] overflow-y-auto'
  const code =
    'mt-2.5 rounded-md bg-well px-3 py-2 font-mono text-xs leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere]'

  const answered = $derived(
    !!question && !!(answers[question.id]?.length || other[question.id]?.trim())
  )
  const ready = $derived(answered && (!request.learn || !!reasons[question!.id]?.trim()))
  /** Set once a reason was skipped, for the questions of this request. */
  let skipped = false

  async function respond(option: string, value?: Record<string, string[]>) {
    if (sending) return
    sending = true
    await chat.respond(
      request,
      option,
      value,
      request.learn ? { reasons: $state.snapshot(reasons), skip: skipped } : {}
    )
    sending = false
  }
  function pick(label: string) {
    if (!question) return
    const chosen = answers[question.id] ?? []
    if (question.multi)
      answers[question.id] = chosen.includes(label)
        ? chosen.filter((l) => l !== label)
        : [...chosen, label]
    else {
      answers[question.id] = [label]
      if (request.learn) other[question.id] = ''
      else advance()
    }
  }
  function advance(skip = false) {
    if (!question || !answered || (!ready && !skip)) return
    if (skip) {
      skipped = true
      reasons[question.id] = ''
    }
    const typed = other[question.id]?.trim()
    if (typed) answers[question.id] = [...(question.multi ? (answers[question.id] ?? []) : []), typed]
    if (!answers[question.id]?.length) return
    if (index < request.questions!.length - 1) index++
    else void respond('answer', $state.snapshot(answers))
  }
  function keys(event: KeyboardEvent) {
    const target = event.target as HTMLElement
    const typing =
      target.matches('input, textarea, [contenteditable]') &&
      !(target.matches('[data-composer]') && !(target as HTMLTextAreaElement).value)
    if (
      typing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !chat.active ||
      app.settingsPage ||
      app.palette ||
      app.interactions.length
    )
      return
    const n = +event.key - 1
    if (!(n >= 0)) return
    if (request.kind === 'approval' && request.options[n]) {
      event.preventDefault()
      void respond(request.options[n].id)
    } else if (question?.options[n]) {
      event.preventDefault()
      pick(question.options[n].label)
    }
  }
</script>

<svelte:window onkeydown={keys} />

<section class="px-4 pt-3 pb-3.5" aria-label={request.title}>
  <header class="flex items-center gap-2">
    {#if request.kind === 'approval'}<Shield class="size-4 text-waiting" />{:else}<Question
        class="size-4 text-waiting"
      />{/if}
    <h3
      class={[
        'min-w-0 text-base font-medium',
        question ? 'max-h-36 overflow-y-auto [overflow-wrap:anywhere]' : 'truncate'
      ]}
    >
      {question?.text ?? request.title}
    </h3>
    {#if environment === 'production'}<span transition:fade class="text-xs font-medium text-waiting"
        >production</span
      >{/if}
    {#if count > 1}<span transition:fade class="ml-auto shrink-0 text-xs text-faint tabular"
        >1 of {count}</span
      >{/if}
    {#if (request.questions?.length ?? 0) > 1}<span
        transition:fade
        class="ml-auto shrink-0 text-xs text-faint tabular"
        >{index + 1} of {request.questions!.length}</span
      >{/if}
  </header>
  {#if request.kind === 'approval'}
    <!-- Only this part scrolls, so the answers stay on screen however long the request is. -->
    <div class="{limit} -mx-1 px-1">
      {#if view.detail}<p
          class="mt-1 text-sm whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]"
        >
          {view.detail}
        </p>{/if}
      <!-- Before the command: a flag that changes what it may do must not need scrolling. -->
      {#if view.rest}<pre class="{code} text-muted-foreground">{view.rest}</pre>{/if}
      {#if view.command}<pre class={code}><Highlight
            inline
            code={view.command}
            lang="shellscript"
          /></pre>{/if}
      {#if request.files?.length}<EditCard files={request.files} open />{/if}
    </div>
    <div in:fade class="mt-3 flex flex-wrap gap-2">
      {#each request.options as option, i (option.id)}
        <Button
          size="sm"
          disabled={sending}
          variant={option.tone === 'primary'
            ? 'default'
            : option.tone === 'danger'
              ? 'ghost'
              : 'secondary'}
          onclick={() => respond(option.id)}
          >{option.label}<span class="opacity-55 tabular">{i + 1}</span></Button
        >
      {/each}
    </div>
  {:else if question}
    <div in:fade class="mt-2 -mx-2 flex flex-col {limit}">
      {#each question.options as option, i (option.label)}
        {@const chosen = answers[question.id]?.includes(option.label)}
        <button
          animate:flip
          transition:slide
          class={[
            'flex min-h-9 items-start gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent',
            chosen && 'bg-selected'
          ]}
          aria-pressed={chosen}
          disabled={sending}
          onclick={() => pick(option.label)}
        >
          <span class="mt-px w-3 text-center text-xs text-faint tabular">{i + 1}</span>
          <span class="min-w-0 text-sm"
            ><span class="font-medium">{option.label}</span>{#if option.detail}<span
                transition:fade
                class="block text-muted-foreground">{option.detail}</span
              >{/if}</span
          >
        </button>
      {/each}
    </div>
    <form
      in:fade
      class="mt-2 flex flex-wrap gap-2"
      onsubmit={(e) => {
        e.preventDefault()
        advance()
      }}
    >
      <Input
        class="min-w-40 flex-1"
        placeholder="Something else"
        aria-label="Another answer"
        bind:value={() => other[question.id] ?? '', (v) => (other[question.id] = v as string)}
      />
      {#if request.learn}
        <Input
          class="basis-full"
          placeholder="Why this one?"
          aria-label="Why this one?"
          bind:value={() => reasons[question.id] ?? '', (v) => (reasons[question.id] = v as string)}
        />
        {#if chat === app}<Button
            variant="secondary"
            onclick={() => tutor.ask({ request: request.id, question: question.id })}
            ><Learn />Teach me</Button
          >{/if}
        <span class="grow"></span>
        <Button variant="ghost" disabled={sending || !answered} onclick={() => advance(true)}
          >Skip the reason</Button
        >
      {/if}
      {#if index > 0}<Button variant="ghost" onclick={() => index--}>Back</Button>{/if}
      <Button type="submit" disabled={sending || !ready}
        >{index < request.questions!.length - 1 ? 'Next' : 'Answer'}</Button
      >
    </form>
  {/if}
</section>
