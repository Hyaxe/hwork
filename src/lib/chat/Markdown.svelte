<script lang="ts">
  import { marked, type Token, type Tokens } from 'marked'
  import DOMPurify from 'dompurify'
  import { parseSeries, type Series } from './series'
  import SeriesChart from './SeriesChart.svelte'
  import Code from './Code.svelte'
  import { files } from '$lib/files/state.svelte'
  import { app } from '$lib/app/app.svelte'

  let { text, live = false }: { text: string; live?: boolean } = $props()

  type Part =
    | { kind: 'html'; html: string }
    | { kind: 'code'; code: string; lang: string }
    | { kind: 'chart'; data: Series }
  const tags =
    'p br em strong code ul ol li table tr td th thead tbody blockquote hr h1 h2 h3 h4 h5 h6 s del a input'.split(
      ' '
    )

  function clean(group: Token[]) {
    return DOMPurify.sanitize(marked.parser(group), {
      ALLOWED_TAGS: tags,
      ALLOWED_ATTR: ['href', 'align', 'type', 'checked', 'disabled', 'start']
    })
  }
  const parts = $derived.by(() => {
    const result: Part[] = []
    let group: Token[] = []
    const flush = () => {
      if (group.length) result.push({ kind: 'html', html: clean(group) })
      group = []
    }
    for (const token of marked.lexer(text)) {
      if (token.type !== 'code') {
        group.push(token)
        continue
      }
      flush()
      const { text: code, lang = '' } = token as Tokens.Code
      const data = lang === 'hwork-chart' ? parseSeries(code) : null
      result.push(data ? { kind: 'chart', data } : { kind: 'code', code, lang: lang.split(/\s/)[0] })
    }
    flush()
    return result
  })

  /** Web links open outside. Everything else is treated as a project file, with an optional line. */
  function follow(event: MouseEvent) {
    const link = (event.target as HTMLElement).closest('a')
    if (!link) return
    event.preventDefault()
    const href = link.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) return void window.open(href, '_blank', 'noopener,noreferrer')
    if (/^[a-z]+:/i.test(href) && !/^[a-z]:[\\/]/i.test(href)) return
    const [, path, line] = /^(.*?)(?:(?::|#L)(\d+))?$/.exec(decodeURIComponent(href)) ?? []
    if (!path) return
    app.panelTab = 'files'
    files.open(path, line ? +line : undefined)
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="markdown" onclick={follow}>
  {#each parts as part, i (i)}
    {#if part.kind === 'html'}{@html part.html}
    {:else if part.kind === 'chart'}<SeriesChart data={part.data} />
    {:else}<Code code={part.code} lang={part.lang} live={live && i === parts.length - 1} />{/if}
  {/each}
</div>

<style>
  .markdown {
    font-size: var(--chat-size);
    line-height: 1.6;
    color: var(--foreground);
    overflow-wrap: anywhere;
  }
  .markdown > :global(:first-child) {
    margin-top: 0;
  }
  .markdown > :global(:last-child) {
    margin-bottom: 0;
  }
  .markdown :global(p) {
    margin: 0.7em 0;
  }
  .markdown :global(:is(h1, h2, h3, h4, h5, h6)) {
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.35;
    margin: 1.5em 0 0.5em;
  }
  .markdown :global(h1) {
    font-size: 1.3em;
  }
  .markdown :global(h2) {
    font-size: 1.16em;
  }
  .markdown :global(h3) {
    font-size: 1.05em;
  }
  .markdown :global(strong) {
    font-weight: 600;
  }
  .markdown :global(:is(ul, ol)) {
    margin: 0.7em 0;
    padding-left: 1.5em;
  }
  .markdown :global(ul) {
    list-style: disc;
  }
  .markdown :global(ol) {
    list-style: decimal;
  }
  .markdown :global(li) {
    margin: 0.25em 0;
    padding-left: 0.2em;
  }
  .markdown :global(li::marker) {
    color: var(--faint);
  }
  .markdown :global(li > :is(ul, ol)) {
    margin: 0.25em 0;
  }
  .markdown :global(:not(pre) > code) {
    font: 400 0.84em var(--font-code);
    background: var(--accent);
    border-radius: 5px;
    padding: 0.14em 0.36em;
  }
  .markdown :global(a) {
    color: var(--foreground);
    text-decoration: underline;
    text-decoration-color: var(--faint);
    text-underline-offset: 3px;
  }
  .markdown :global(a:hover) {
    text-decoration-color: currentColor;
  }
  .markdown :global(table) {
    display: block;
    width: max-content;
    max-width: 100%;
    overflow-x: auto;
    margin: 0.9em 0;
    font-size: 0.9em;
    font-variant-numeric: tabular-nums;
  }
  .markdown :global(:is(th, td)) {
    border-bottom: 1px solid var(--border);
    padding: 0.42em 1.4em 0.42em 0;
    text-align: left;
    vertical-align: top;
    /* Wide tables scroll. Breaking anywhere would squeeze every column to a few letters. */
    overflow-wrap: break-word;
  }
  .markdown :global(:is(th, td)[align='right']) {
    text-align: right;
  }
  .markdown :global(th) {
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .markdown :global(blockquote) {
    margin: 0.9em 0;
    padding-left: 1em;
    border-left: 2px solid var(--input);
    color: var(--secondary-foreground);
  }
  .markdown :global(hr) {
    margin: 1.4em 0;
    border: 0;
    border-top: 1px solid var(--border);
  }
</style>
