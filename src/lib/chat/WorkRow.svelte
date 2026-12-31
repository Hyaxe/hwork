<script lang="ts">
  import Terminal from '@lucide/svelte/icons/terminal'
  import Search from '@lucide/svelte/icons/search'
  import FileText from '@lucide/svelte/icons/file-text'
  import Wrench from '@lucide/svelte/icons/wrench'
  import Brain from '@lucide/svelte/icons/brain'
  import Bot from '@lucide/svelte/icons/bot'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import { Spinner } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { duration } from '$lib/app/format'
  import type { Item } from '$lib/app/types'
  import { useChat } from './context'
  import { describe, textOf } from './work'
  import Highlight from './Highlight.svelte'
  import Markdown from './Markdown.svelte'
  import MediaCard from './MediaCard.svelte'
  import { sourceOf } from './media'
  import { viewer } from './viewer.svelte'

  let { item, stopped = false }: { item: Item; stopped?: boolean } = $props()
  const chat = useChat()
  let open = $state(false)
  const view = $derived(describe(item, stopped))
  const Icon = $derived(
    item.kind === 'command'
      ? Terminal
      : item.kind === 'reasoning'
        ? Brain
        : item.kind === 'subagent'
          ? Bot
          : /^Read/.test(view.verb)
            ? FileText
            : /^Search/.test(view.verb)
              ? Search
              : Wrench
  )
  const took = $derived(item.started && item.finished ? item.finished - item.started : 0)
  const body = $derived(
    item.kind === 'command'
      ? (item.output ?? '')
      : item.kind === 'tool'
        ? textOf(item.output).replace(/^Untrusted resource output\..*\n/, '')
        : 'text' in item
          ? (item.text ?? '')
          : ''
  )
  /** A picture the agent looked at. It has no text to show. */
  const seen = $derived.by(() => {
    if (item.kind !== 'tool' || !/^(?:read|read_file|view|view_image)$/i.test(item.name)) return ''
    let input: unknown = item.input
    if (typeof input === 'string')
      try {
        input = JSON.parse(input)
      } catch {
        return ''
      }
    const { file_path, filePath, path } = (input ?? {}) as Record<string, unknown>
    const file = file_path ?? filePath ?? path
    return typeof file === 'string' && sourceOf(file)?.type === 'image' ? file : ''
  })
</script>

<div>
  <button
    class="group/row flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-sm transition-colors hover:bg-muted"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    {#if item.status === 'running'}<Spinner class="mx-px" />{:else}<Icon
        class="size-4 text-faint"
      />{/if}
    <span class={['shrink-0', item.status === 'running' ? 'shimmer' : 'text-muted-foreground']}
      >{view.verb}</span
    >
    <span class={['min-w-0 truncate text-secondary-foreground', view.mono && 'font-mono text-xs']}
      >{view.subject}</span
    >
    <span class="ml-auto flex shrink-0 items-center gap-2 pl-2 text-xs text-faint tabular">
      {#if item.status === 'failed'}<span in:fade class="text-destructive"
          >{item.kind === 'command' && item.exitCode != null ? 'exit ' + item.exitCode : 'failed'}</span
        >{/if}
      {#if took > 900}{duration(took)}{/if}
      <Chevron
        class={[
          'size-3.5 transition-transform',
          open
            ? 'rotate-90'
            : 'opacity-0 group-hover/row:opacity-100 group-focus-visible/row:opacity-100'
        ]}
      />
    </span>
  </button>
  {#if open}
    <div transition:slide class="mt-0.5 mb-1.5 ml-7">
      {#if seen}
        <MediaCard
          href={seen}
          onopen={() => viewer.show([{ href: seen, alt: '' }], 0, chat.thread?.id)}
        />
      {:else if item.kind === 'reasoning' || item.kind === 'subagent'}
        <div in:fade class="text-muted-foreground [--chat-size:var(--ui-size)]">
          <Markdown text={body || 'No details reported.'} />
        </div>
      {:else}
        <div
          in:fade
          class="max-h-80 overflow-auto rounded-lg border bg-well px-3 py-2 font-mono text-xs leading-[1.6]"
        >
          {#if item.kind === 'command'}<pre
              transition:slide
              class="whitespace-pre-wrap text-foreground"><span class="text-faint select-none"
                >$ </span><Highlight inline code={item.command} lang="shellscript" /></pre>{/if}
          {#if item.kind === 'tool' && item.input}<pre
              transition:slide
              class="whitespace-pre-wrap text-muted-foreground">{textOf(item.input)}</pre>{/if}
          {#if body}<pre in:fade class="mt-1 whitespace-pre-wrap text-muted-foreground">{body.slice(
                -20000
              )}</pre>
          {:else if item.status !== 'running'}<p in:fade class="mt-1 text-faint">No output</p>{/if}
        </div>
      {/if}
    </div>
  {/if}
</div>
