<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy'
  import Check from '@lucide/svelte/icons/check'
  import Fork from '@lucide/svelte/icons/git-fork'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Retry from '@lucide/svelte/icons/rotate-ccw'
  import Alert from '@lucide/svelte/icons/circle-alert'
  import { Button, Tip } from '$lib/ui'
  import { fade, rise } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { compact, duration, modelName, providerMarks, providerNames } from '$lib/app/format'
  import type { Turn } from '$lib/app/types'
  import { useChat } from './context'
  import { blocks, outdated } from './work'
  import { viewer } from './viewer.svelte'
  import Markdown from './Markdown.svelte'
  import WorkLog from './WorkLog.svelte'
  import EditCard from './EditCard.svelte'
  import ChoiceCard from './ChoiceCard.svelte'
  import ResourceCard from './ResourceCard.svelte'
  import SubagentRow from './SubagentRow.svelte'
  import Reports from './Reports.svelte'
  import Code from './Code.svelte'
  import SnippetCard from './SnippetCard.svelte'
  import { fences, unpack } from './snippet'

  let { turn, last }: { turn: Turn; last: boolean } = $props()
  const chat = useChat()
  let copied = $state(false)
  let expanded = $state(false)
  const live = $derived(!turn.finished)
  const view = $derived(blocks(turn.items))
  const old = $derived(live ? [] : outdated(turn.items))
  const hasText = $derived(turn.items.some((i) => i.kind === 'text' && i.text))
  const waiting = $derived(live && !turn.items.some((i) => i.status === 'running'))
  const answer = $derived(
    turn.items
      .filter((i) => i.kind === 'text')
      .map((i) => ('text' in i ? i.text : ''))
      .join('\n\n') || turn.text
  )
  async function copy() {
    await navigator.clipboard.writeText(answer)
    copied = true
    setTimeout(() => (copied = false), 1200)
  }
  function preview(id: string) {
    const shown = (turn.attachments ?? []).filter((file) => file.url)
    viewer.show(
      shown.map((file) => ({ href: file.url!, alt: file.name })),
      shown.findIndex((file) => file.id === id)
    )
  }
  async function fork() {
    const id = await chat.act('fork', { turn: turn.id })
    if (id) {
      await app.refresh()
      await chat.open(id)
    }
  }
</script>

{#snippet words(text: string)}{#each text.split(/(`[^`\n]+`)/) as piece, i (i)}{#if i % 2}<code
        class="rounded-[5px] bg-accent px-[0.36em] py-[0.14em] font-mono text-[0.84em]"
        >{piece.slice(1, -1)}</code
      >{:else}{piece}{/if}{/each}{/snippet}

{#snippet userMessage(text: string, clamp: boolean)}
  {@const message = unpack(text)}
  {@const long = clamp && (message.text.length > 1400 || message.text.split('\n').length > 18)}
  <div class="group/user mt-4 mb-1 flex flex-col items-end first:mt-0">
    {#if turn.attachments?.length}
      <div class="mb-2 flex flex-wrap justify-end gap-2">
        {#each turn.attachments as file (file.id)}
          {#if file.url}<button
              class="cursor-zoom-in rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Preview {file.name}"
              onclick={() => preview(file.id)}
              ><img
                src={file.url}
                alt={file.name}
                class="max-h-52 rounded-lg border object-cover"
              /></button
            >
          {:else}<span class="rounded-md border px-2 py-1 text-xs text-muted-foreground"
              >{file.name}</span
            >{/if}
        {/each}
      </div>
    {/if}
    {#if message.snippets.length}
      <div class="mb-2 flex flex-wrap justify-end gap-2">
        {#each message.snippets as snippet, i (i)}<SnippetCard {snippet} />{/each}
      </div>
    {/if}
    {#if message.text}<div
        class={[
          'relative max-w-[85%] overflow-hidden rounded-xl bg-(--bubble) px-3.5 py-2 text-(length:--chat-size) leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere]',
          long && !expanded && 'max-h-72'
        ]}
      >
        {#each fences(message.text) as part, i (i)}{#if 'code' in part}<div class="whitespace-normal">
              <Code code={part.code} lang={part.lang} />
            </div>{:else}{@render words(part.text)}{/if}{/each}
        {#if long && !expanded}<button
            class="absolute inset-x-0 bottom-0 bg-linear-to-t from-(--bubble) via-(--bubble) to-transparent pt-10 pb-2 text-sm text-muted-foreground hover:text-foreground"
            onclick={() => (expanded = true)}>Show all</button
          >{/if}
      </div>{/if}
    <div
      class="mt-1 flex h-6 opacity-0 transition-opacity group-focus-within/user:opacity-100 group-hover/user:opacity-100"
    >
      <Button variant="ghost" size="xs" onclick={() => chat.insert(text)}><Pencil />Edit as new</Button>
    </div>
  </div>
{/snippet}

<article in:rise class="mt-7 first:mt-0" data-turn={turn.id} aria-busy={live}>
  {#if turn.reports}<Reports {turn} />{:else if turn.resumed}
    <p class="my-2 text-sm text-faint">hwork is open again and went on with this reply.</p>
  {:else}{@render userMessage(turn.prompt, true)}{/if}
  <div class="min-w-0">
    {#each view as block, i (block.id)}
      <div in:rise={{ y: 4 }}>
        {#if block.kind === 'work'}
          <WorkLog
            stopped={turn.step === 'Stopped' || turn.step === 'Interrupted'}
            items={block.items}
            live={live && i === view.length - 1}
          />
        {:else if block.item.kind === 'text'}
          <div class="my-4">
            <Markdown text={block.item.text} live={block.item.status === 'running'} />
          </div>
        {:else if block.item.kind === 'user'}
          {@render userMessage(block.item.text, false)}
        {:else if block.item.kind === 'edit'}
          <EditCard files={block.item.files} status={block.item.status} />
        {:else if block.item.kind === 'choice'}
          <ChoiceCard item={block.item} />
        {:else if block.item.kind === 'tool'}
          <ResourceCard item={block.item} />
        {:else if block.item.kind === 'subagent' && block.item.thread}
          <div class="-mx-2 my-0.5">
            <SubagentRow thread={block.item.thread} title={block.item.title} />
          </div>
        {:else if block.item.kind === 'notice'}
          <p
            class={[
              'my-2 text-sm',
              block.item.level === 'error'
                ? 'text-destructive'
                : block.item.level === 'warn'
                  ? 'text-waiting'
                  : 'text-muted-foreground'
            ]}
          >
            {block.item.text}
          </p>
        {/if}
      </div>
    {/each}
    {#if !hasText && turn.text && !live}<div class="my-4"><Markdown text={turn.text} /></div>{/if}
    {#if waiting}<p in:fade={{ delay: 120 }} class="my-3 text-sm">
        <span class="shimmer">Working</span>
      </p>{/if}

    {#if old.length}<p in:fade class="my-2 text-sm [overflow-wrap:anywhere] text-faint">
        From before the last edit: {old.join(', ')}
      </p>{/if}

    {#if turn.error || turn.step === 'Failed'}
      <div
        role="alert"
        in:rise={{ y: 4 }}
        class="my-3 flex min-h-11 items-center gap-2.5 rounded-lg bg-destructive/10 py-2 pr-2.5 pl-3 text-sm"
      >
        <Alert class="size-4 text-destructive" />
        <p class="min-w-0 grow [overflow-wrap:anywhere]">
          {turn.error || 'The provider stopped before finishing.'}
        </p>
        {#if last}<Button variant="secondary" size="xs" onclick={() => chat.send(turn.prompt)}
            ><Retry />Try again</Button
          >{/if}
      </div>
    {:else if turn.step === 'Interrupted' || turn.step === 'Stopped'}
      <p in:fade class="my-2 text-sm text-faint">
        {turn.step === 'Stopped'
          ? 'You stopped this reply.'
          : last
            ? 'hwork closed before this reply finished. Send a message to continue.'
            : 'hwork closed before this reply finished.'}
      </p>
    {/if}

    {#if !live}
      <footer transition:fade class="-ml-1.5 flex h-7 items-center gap-0.5 text-xs text-faint tabular">
        {#if answer}
          <Tip text="Copy answer"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-xs"
                aria-label="Copy answer"
                onclick={copy}
                >{#if copied}<Check class="text-positive" />{:else}<Copy />{/if}</Button
              >{/snippet}</Tip
          >
          {#if turn.step === 'Done' || turn.step === 'Imported'}
            <Tip text="Fork from here"
              >{#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Fork from here"
                  onclick={fork}><Fork /></Button
                >{/snippet}</Tip
            >
          {/if}
        {/if}
        <span class="ml-1.5 flex items-center gap-1.5">
          <img
            src={providerMarks[turn.provider]}
            alt=""
            class="size-3 object-contain opacity-60"
          />{turn.model ? modelName(turn.model) : providerNames[turn.provider]}
          {#if turn.finished}<span aria-hidden="true">·</span>{duration(
              turn.finished - turn.started
            )}{/if}
          {#if turn.tokens}<span aria-hidden="true">·</span>{compact(turn.tokens)} tokens{/if}
        </span>
      </footer>
    {/if}
  </div>
</article>
