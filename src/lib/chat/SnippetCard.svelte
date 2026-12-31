<script lang="ts">
  import Alert from '@lucide/svelte/icons/circle-alert'
  import Braces from '@lucide/svelte/icons/braces'
  import Copy from '@lucide/svelte/icons/copy'
  import Query from '@lucide/svelte/icons/database'
  import Table from '@lucide/svelte/icons/table-2'
  import Terminal from '@lucide/svelte/icons/square-terminal'
  import X from '@lucide/svelte/icons/x'
  import { Button, Dialog } from '$lib/ui'
  import { app } from '$lib/app/app.svelte'
  import Highlight from './Highlight.svelte'
  import Markdown from './Markdown.svelte'
  import type { Snippet } from './snippet'

  let {
    snippet,
    remove
  }: {
    snippet: Snippet
    /** Given while the message is being written: shows a compact card with a remove button. */
    remove?: () => void
  } = $props()

  const looks = {
    terminal: { icon: Terminal, label: 'Terminal', tone: 'text-positive' },
    code: { icon: Braces, label: 'Code', tone: 'text-working' },
    query: { icon: Query, label: 'Query', tone: 'text-(--tone-number)' },
    data: { icon: Table, label: 'Data', tone: 'text-waiting' },
    error: { icon: Alert, label: 'Error', tone: 'text-destructive' }
  }
  const look = $derived(looks[snippet.kind])
  const terminal = $derived(snippet.kind === 'terminal')
  const lines = $derived(snippet.text.split('\n'))
  /** Terminals are read from the end, files from the start. */
  const excerpt = $derived((terminal ? lines.slice(-4) : lines.slice(0, 4)).map((l) => l.slice(0, 90)))
  const name = $derived(snippet.title.replace(/^Terminal output from /, ''))
  const detail = $derived(
    look.label + ', ' + (lines.length === 1 ? '1 line' : lines.length.toLocaleString('en') + ' lines')
  )
  let open = $state(false)
  async function copy() {
    await navigator.clipboard.writeText(snippet.text)
    app.toast('Copied')
  }
</script>

<div
  class={[
    'group/snippet relative overflow-hidden rounded-lg border bg-well text-left transition-colors hover:border-input',
    remove ? 'w-56' : 'w-64'
  ]}
  data-snippet={snippet.kind}
>
  <button
    class="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    aria-label="Open {snippet.title}"
    title={snippet.title}
    onclick={() => (open = true)}
  >
    {#if !remove}
      <span
        aria-hidden="true"
        class={[
          'block h-[70px] overflow-hidden px-3 pt-2 font-mono text-[11px] leading-[15px] whitespace-pre',
          terminal
            ? '[mask-image:linear-gradient(to_top,black_55%,transparent)]'
            : '[mask-image:linear-gradient(to_bottom,black_45%,transparent)]'
        ]}><Highlight inline code={excerpt.join('\n')} lang={snippet.lang} {terminal} /></span
      >
    {/if}
    <span class={['flex items-center gap-2.5 p-2', !remove && 'border-t']}>
      <span class="grid size-8 shrink-0 place-items-center rounded-md bg-accent"
        ><look.icon class="size-4 {look.tone}" /></span
      >
      <span class={['min-w-0 grow', remove && 'pr-5']}>
        <span class="block truncate text-sm leading-[17px] text-foreground">{name}</span>
        <span class="block truncate text-xs leading-4 text-faint tabular">{detail}</span>
      </span>
    </span>
  </button>
  {#if remove}
    <button
      aria-label="Remove {snippet.title}"
      class="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-md text-faint outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onclick={remove}><X class="size-3" /></button
    >
  {/if}
</div>

{#if open}
  <Dialog
    title={snippet.title}
    description={detail}
    close={() => (open = false)}
    class="w-[min(860px,calc(100vw-32px))]"
  >
    {#if snippet.kind === 'data'}
      <div class="[--chat-size:var(--ui-size)]"><Markdown text={snippet.text} /></div>
    {:else}
      <div
        class="overflow-x-auto rounded-lg border bg-well px-3 py-2.5 font-mono text-(length:--code-size) leading-[1.6] select-text"
      >
        <Highlight code={snippet.text} lang={snippet.lang} {terminal} />
      </div>
    {/if}
    {#snippet footer()}<Button size="sm" variant="secondary" onclick={copy}><Copy />Copy</Button
      >{/snippet}
  </Dialog>
{/if}
