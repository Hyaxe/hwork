<script lang="ts">
  import { onMount } from 'svelte'
  import Right from '@lucide/svelte/icons/circle-check'
  import Wrong from '@lucide/svelte/icons/circle-x'
  import { Button, Dialog, Spinner, Textarea } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { call, listen } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import type { Quiz } from '$lib/app/types'
  import { tutor } from '$lib/chat/tutor.svelte'

  let {
    quiz = $bindable(),
    commit,
    close
  }: { quiz: Quiz; commit: () => void; close: () => void } = $props()

  let answers = $state<string[]>([])
  let sending = $state(false)
  const graded = $derived(quiz.state === 'graded')
  const passed = $derived(graded && quiz.questions.every((q) => q.ok))
  const busy = $derived(quiz.state === 'writing' || quiz.state === 'grading')
  const complete = $derived(quiz.questions.every((q, i) => q.ok || answers[i]?.trim()))

  $effect(() => {
    if (answers.length !== quiz.questions.length) answers = quiz.questions.map((q) => q.given)
  })
  onMount(() =>
    listen((frame: any) => {
      if (frame.event === 'quiz' && frame.quiz.id === quiz.id) show(frame.quiz)
      else if (frame.event === 'connected')
        void call<Quiz>('workspace', 'quiz', { id: quiz.thread, op: 'get', quiz: quiz.id }).then(
          show,
          () => {}
        )
    })
  )
  function show(next: Quiz) {
    quiz = next
    // Nothing in this change was worth a question, so nothing stands in the way.
    if (next.state === 'none') commit()
  }
  async function act(op: 'answer' | 'skip') {
    if (sending) return
    sending = true
    try {
      const next = await call<Quiz>('workspace', 'quiz', {
        id: quiz.thread,
        op,
        quiz: quiz.id,
        ...(op === 'answer' ? { answers: $state.snapshot(answers) } : {})
      })
      if (op === 'skip') commit()
      // The grades may have been pushed before this call returned.
      else if (quiz.state !== 'graded' || !quiz.questions.every((q) => q.ok)) quiz = next
    } catch (error) {
      app.error(error)
    } finally {
      sending = false
    }
  }
  function explain(index: number) {
    // Closing drops the quiz, so its ID is read first.
    const topic = { quiz: quiz.id, index }
    close()
    void tutor.ask(topic)
  }
</script>

<Dialog
  title={passed ? 'You know this change' : 'Before you commit'}
  description={quiz.state === 'writing'
    ? undefined
    : passed
      ? undefined
      : 'Answer in your own words. Another agent reads your answers.'}
  {close}
  class="w-[min(560px,calc(100vw-32px))]"
>
  {#if quiz.state === 'writing'}
    <p in:fade role="status" class="flex items-center gap-2.5 py-3 text-sm text-muted-foreground">
      <Spinner />Reading your change to see if something is worth asking
    </p>
  {:else if quiz.state === 'failed'}
    <p in:fade role="alert" class="py-3 text-sm">{quiz.error} You can commit without it.</p>
  {:else}
    {#if quiz.error}<p transition:slide role="alert" class="mb-3 text-sm text-destructive">
        {quiz.error}
      </p>{/if}
    <ol in:fade class="flex flex-col gap-5">
      {#each quiz.questions as question, i (i)}
        <li class="[overflow-wrap:anywhere]">
          <label class="block text-sm font-medium" for="quiz-{i}">{question.question}</label>
          {#if question.file}<p class="mt-0.5 font-mono text-xs text-faint">{question.file}</p>{/if}
          <Textarea
            id="quiz-{i}"
            rows={2}
            class="mt-2 resize-none"
            data-autofocus={i === 0 ? '' : undefined}
            disabled={busy || question.ok}
            bind:value={() => answers[i] ?? '', (value) => (answers[i] = value as string)}
          />
          {#if question.ok !== undefined}
            <div transition:slide class="mt-2 flex gap-2 text-sm">
              {#if question.ok}<Right class="mt-0.5 size-4 shrink-0 text-positive" />{:else}<Wrong
                  class="mt-0.5 size-4 shrink-0 text-destructive"
                />{/if}
              <div class="min-w-0">
                <p>
                  <span class="font-medium">{question.ok ? 'Right.' : 'Not yet.'}</span>
                  {question.note}
                </p>
                {#if !question.ok}
                  <p class="mt-1 text-muted-foreground">{question.answer}</p>
                  <Button variant="secondary" size="xs" class="mt-2" onclick={() => explain(i)}
                    >Explain it to me</Button
                  >
                {/if}
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ol>
  {/if}
  {#snippet footer()}
    {#if passed || quiz.state === 'failed'}
      <Button onclick={commit}>Commit</Button>
    {:else}
      <Button variant="ghost" disabled={sending} onclick={() => act('skip')}
        >{graded ? 'Commit anyway' : "Skip, I'm in a hurry"}</Button
      >
      {#if quiz.state !== 'writing'}
        <Button disabled={busy || sending || !complete} onclick={() => act('answer')}
          >{#if busy}<Spinner />Reading your answers{:else}{graded
              ? 'Answer again'
              : 'Check my answers'}{/if}</Button
        >
      {/if}
    {/if}
  {/snippet}
</Dialog>
