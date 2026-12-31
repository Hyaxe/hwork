<script lang="ts">
  import type { Snippet } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import Unfold from '@lucide/svelte/icons/unfold-vertical'
  import Mention from '@lucide/svelte/icons/at-sign'
  import X from '@lucide/svelte/icons/x'
  import { highlight, languageOf, lineHtml, escape, type Token } from '$lib/code/highlight'
  import { Button, Spinner } from '$lib/ui'
  import { parseDiff, type FileDiff, type Hunk, type Line } from './diff'

  let {
    diff,
    path,
    mode = 'unified',
    compact = false,
    wrap = true,
    context,
    actions,
    mention
  }: {
    diff: string
    path: string
    mode?: 'unified' | 'split'
    /** Tighter rows and one number column, for diffs inside a message. */
    compact?: boolean
    wrap?: boolean
    /** Returns the full new text, so unchanged lines between hunks can be opened. */
    context?: () => Promise<string>
    /** Controls for one hunk, such as stage and discard. */
    actions?: Snippet<[Hunk]>
    /** Turns on line selection in the gutter. */
    mention?: (range: { from: number; to: number; side: 'old' | 'new'; text: string }) => void
  } = $props()

  type Gap = { from: number; to: number; shift: number }
  type Block =
    | { type: 'bar'; key: string; hunk?: Hunk; gap?: Gap }
    | { type: 'lines'; key: string; lines: Line[] }
    | { type: 'fold'; key: string; lines: Line[] }

  const keep = 3
  const foldFrom = 12
  const step = 1500

  const file = $derived<FileDiff | undefined>(parseDiff(diff, path)[0])
  const opened = new SvelteSet<string>()
  let tokens = $state.raw(new Map<Line, Token[]>())
  let full = $state.raw<string[] | null>(null)
  let fullTokens = $state.raw<Token[][]>([])
  let loading = $state('')
  let problem = $state('')
  let shown = $state(step)

  /** Component files switch language by region, and a hunk rarely includes the opening tag. */
  function languageFor(lines: Line[]) {
    const language = languageOf(path)
    if (language !== 'svelte' && language !== 'vue') return language
    const text = lines.map((line) => line.text).filter((line) => line.trim())
    if (text.some((line) => /^\s*(<\/?[\w!]|\{[#:/@])/.test(line))) return language
    return text.some((line) => /^\s*(--)?[\w-]+\s*:\s*[^;]+;\s*$|^\s*[.#&:@][\w-].*\{\s*$/.test(line))
      ? 'css'
      : 'typescript'
  }

  $effect(() => {
    const target = file
    const stop = new AbortController()
    opened.clear()
    tokens = new Map()
    full = null
    fullTokens = []
    problem = ''
    shown = step
    selection = null
    void (async () => {
      for (const hunk of target?.hunks ?? []) {
        const language = languageFor(hunk.lines)
        if (!language) return
        const before = hunk.lines.filter((line) => line.kind !== 'added')
        const after = hunk.lines.filter((line) => line.kind !== 'removed')
        const [old, next] = await Promise.all(
          [before, after].map((lines) =>
            highlight(lines.map((l) => l.text).join('\n'), language, stop.signal)
          )
        )
        if (stop.signal.aborted) return
        const merged = new Map(tokens)
        before.forEach((line, i) => merged.set(line, old[i]))
        after.forEach((line, i) => merged.set(line, next[i]))
        tokens = merged
      }
    })()
    return () => stop.abort()
  })

  const html = (line: Line) => {
    const known = tokens.get(line) ?? (full && line.next ? fullTokens[line.next - 1] : undefined)
    return known
      ? lineHtml(known, line.marks)
      : line.marks
        ? lineHtml([{ text: line.text }], line.marks)
        : escape(line.text)
  }

  const blocks = $derived.by(() => {
    const out: Block[] = []
    if (!file) return out
    let next = 1
    let budget = shown
    const push = (key: string, lines: Line[]) => {
      if (budget <= 0 || !lines.length) return
      out.push({ type: 'lines', key, lines: lines.slice(0, budget) })
      budget -= lines.length
    }
    for (const [index, hunk] of file.hunks.entries()) {
      if (budget <= 0) break
      const hidden = file.numbered && file.change !== 'add' && hunk.nextStart > next
      bar(
        'g' + index,
        hidden
          ? { from: next, to: hunk.nextStart - 1, shift: hunk.oldStart - hunk.nextStart }
          : undefined,
        hunk
      )
      // Long unchanged runs inside a hunk fold the same way as the space between hunks.
      let start = 0
      for (let i = 0; i <= hunk.lines.length;) {
        let end = i
        while (hunk.lines[end]?.kind === 'context') end++
        const head = i === 0 ? 0 : keep
        const tail = end === hunk.lines.length ? 0 : keep
        const key = 'f' + index + ':' + i
        if (end - i - head - tail >= foldFrom && !opened.has(key)) {
          push('l' + index + ':' + start, hunk.lines.slice(start, i + head))
          if (budget > 0) out.push({ type: 'fold', key, lines: hunk.lines.slice(i + head, end - tail) })
          start = end - tail
        }
        i = end + 1
      }
      push('l' + index + ':' + start, hunk.lines.slice(start))
      next = hunk.nextEnd
    }
    const last = file.hunks.at(-1)
    if (last && budget > 0 && full && last.nextEnd <= full.length && opened.size)
      bar('end', { from: last.nextEnd, to: full.length, shift: last.oldEnd - last.nextEnd })
    return out

    /** The strip above a hunk: what is hidden before it, and what can be done with it. */
    function bar(key: string, gap: Gap | undefined, hunk?: Hunk) {
      const lines =
        gap && opened.has(key)
          ? full?.slice(gap.from - 1, gap.to).map((text, i): Line => {
              const next = gap.from + i
              return { kind: 'context', text, next, old: next + gap.shift }
            })
          : undefined
      if (lines) push(key + ':open', lines)
      if ((gap && !lines) || (hunk && actions && file?.numbered))
        out.push({ type: 'bar', key, hunk, gap: lines ? undefined : gap })
    }
  })
  const total = $derived(file?.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0) ?? 0)

  async function open(block: Extract<Block, { type: 'bar' | 'fold' }>) {
    if (block.type === 'fold') return void opened.add(block.key)
    if (!context) return
    if (!full) {
      loading = block.key
      problem = ''
      const source = file
      try {
        const text = (await context()).replace(/\r\n?/g, '\n')
        if (source !== file) return
        full = text.split('\n')
        if (full.at(-1) === '') full = full.slice(0, -1)
        void highlight(text, path).then((lines) => {
          if (source === file) fullTokens = lines
        })
      } catch (error) {
        problem = (error as Error).message
        return
      } finally {
        loading = ''
      }
    }
    opened.add(block.key)
  }

  /** Lines a split row shows side by side. */
  function pairs(lines: Line[]) {
    const out: [Line | null, Line | null][] = []
    for (let i = 0; i < lines.length;) {
      if (lines[i].kind === 'context') {
        out.push([lines[i], lines[i]])
        i++
        continue
      }
      const removed: Line[] = []
      const added: Line[] = []
      while (lines[i]?.kind === 'removed') removed.push(lines[i++])
      while (lines[i]?.kind === 'added') added.push(lines[i++])
      for (let n = 0; n < Math.max(removed.length, added.length); n++)
        out.push([removed[n] ?? null, added[n] ?? null])
    }
    return out
  }

  let selection = $state<{ side: 'old' | 'new'; from: number; to: number } | null>(null)
  let dragging = $state(false)
  const range = $derived(
    selection && {
      side: selection.side,
      from: Math.min(selection.from, selection.to),
      to: Math.max(selection.from, selection.to)
    }
  )
  const picked = (n: number | undefined, side: 'old' | 'new') =>
    !!range && n !== undefined && range.side === side && n >= range.from && n <= range.to
  function numberAt(event: PointerEvent) {
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-n]')
    return cell && { n: Number(cell.dataset.n), side: cell.dataset.side as 'old' | 'new' }
  }
  function down(event: PointerEvent) {
    if (!mention || event.button || !(event.target as HTMLElement).closest('.no')) return
    const hit = numberAt(event)
    if (!hit) return
    event.preventDefault()
    if (event.shiftKey && selection?.side === hit.side) selection.to = hit.n
    else selection = { side: hit.side, from: hit.n, to: hit.n }
    dragging = true
  }
  function over(event: PointerEvent) {
    if (!dragging || !selection) return
    const hit = numberAt(event)
    if (hit?.side === selection.side) selection.to = hit.n
  }
  function send() {
    if (!range || !file) return
    const text: string[] = []
    for (const block of blocks)
      if (block.type === 'lines')
        for (const line of block.lines) {
          const n = range.side === 'old' ? line.old : line.next
          if (
            n !== undefined &&
            n >= range.from &&
            n <= range.to &&
            line.kind !== (range.side === 'old' ? 'added' : 'removed')
          )
            text.push(line.text)
        }
    mention?.({ ...range, text: text.join('\n') })
    selection = null
  }
</script>

<svelte:window
  onpointerup={() => (dragging = false)}
  onkeydown={(event) => {
    if (event.key === 'Escape' && selection) {
      selection = null
      event.stopPropagation()
    }
  }}
/>

{#snippet number(n: number | undefined, side: 'old' | 'new', extra = '')}
  <span class="no {extra}" class:picked={picked(n, side)}>{n ?? ''}</span>
{/snippet}

{#snippet popover()}
  <span class="pop surface-float">
    <span class="px-1.5 text-xs text-muted-foreground tabular"
      >{range!.from === range!.to
        ? 'Line ' + range!.from
        : 'Lines ' + range!.from + '–' + range!.to}</span
    >
    <Button variant="ghost" size="xs" class="text-foreground" onclick={send}><Mention />Mention</Button>
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label="Clear selection"
      onclick={() => (selection = null)}><X /></Button
    >
  </span>
{/snippet}

{#snippet fold(count: number, busy: boolean, run?: () => void)}
  <button
    class="fold"
    disabled={!run || busy}
    onclick={run}
    aria-label={'Show ' + count + ' unchanged lines'}
  >
    {#if busy}<Spinner class="size-3" />{:else}<Unfold class="size-3" />{/if}
    <span class="whitespace-nowrap">{count} unchanged {count === 1 ? 'line' : 'lines'}</span>
  </button>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="diff"
  class:compact
  class:nowrap={!wrap && mode === 'unified'}
  class:bare={file && !file.numbered}
  class:whole={file &&
    (!file.added || !file.removed) &&
    !file.hunks.some((h) => h.lines.some((l) => l.kind === 'context'))}
  class:mentions={!!mention}
  onpointerdown={down}
  onpointerover={over}
>
  {#if !file}
    <p class="note">No changes in this file.</p>
  {:else if file.binary}
    <p class="note">Binary file. There is no text to compare.</p>
  {:else if !file.hunks.length}
    <p class="note">
      {file.change === 'rename'
        ? 'Renamed from ' + file.from + ' with no other changes.'
        : file.notes.length
          ? 'Only the file mode changed.'
          : 'Empty file.'}
    </p>
  {:else}
    <div class="body">
      {#each blocks as block (block.key)}
        {#if block.type === 'bar'}
          <div class="bar">
            {#if block.gap}{@render fold(
                block.gap.to - block.gap.from + 1,
                loading === block.key,
                context && (() => open(block))
              )}{/if}
            <span class="section" class:alone={!block.gap}
              >{block.hunk &&
                (block.hunk.section ||
                  (!block.gap && 'Line ' + (block.hunk.nextStart || block.hunk.oldStart)) ||
                  '')}</span
            >
            {#if block.hunk && actions && file.numbered}<span class="flex shrink-0 pr-1.5"
                >{@render actions(block.hunk)}</span
              >{/if}
          </div>
        {:else if block.type === 'fold'}
          <div class="bar">{@render fold(block.lines.length, false, () => open(block))}</div>
        {:else if mode === 'split'}
          <div class="lines">
            {#each pairs(block.lines) as [left, right]}
              <div class="row pair">
                <div class="cell {left ? left.kind : 'void'}" data-n={left?.old} data-side="old">
                  {@render number(left?.old, 'old')}<code
                    >{#if left}{@html html(left)}{/if}</code
                  >
                  {#if left && range?.side === 'old' && !dragging && left.old === range.to}{@render popover()}{/if}
                </div>
                <div class="cell {right ? right.kind : 'void'}" data-n={right?.next} data-side="new">
                  {@render number(right?.next, 'new')}<code
                    >{#if right}{@html html(right)}{/if}</code
                  >
                  {#if right && range?.side === 'new' && !dragging && right.next === range.to}{@render popover()}{/if}
                </div>
              </div>
            {/each}
          </div>
        {:else}
          <div class="lines">
            {#each block.lines as line}
              {@const side = line.kind === 'removed' ? 'old' : 'new'}
              {@const n = side === 'old' ? line.old : line.next}
              <div class="row {line.kind}" class:chosen={picked(n, side)} data-n={n} data-side={side}>
                {@render number(line.kind === 'added' ? undefined : line.old, 'old', 'first')}
                {@render number(line.kind === 'removed' ? undefined : line.next, 'new', 'second')}
                <span class="no single" class:picked={picked(n, side)}>{n ?? ''}</span>
                <span class="sign" aria-label={line.kind === 'context' ? undefined : line.kind}
                  >{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ''}</span
                ><code>{@html html(line)}</code>
                {#if range?.side === side && !dragging && n === range.to}{@render popover()}{/if}
              </div>
            {/each}
          </div>
        {/if}
      {/each}
      {#if total > shown}
        <button class="more" onclick={() => (shown += step * 2)}
          >Show more, {(total - shown).toLocaleString('en')} lines left</button
        >
      {/if}
    </div>
    {#if problem}<p class="note text-destructive">{problem}</p>{/if}
  {/if}
</div>

<style>
  .diff {
    container-type: inline-size;
    background: var(--well);
    font-size: var(--code-size);
    line-height: 1.6;
    --add: color-mix(in oklab, var(--positive) 11%, transparent);
    --del: color-mix(in oklab, var(--destructive) 12%, transparent);
    --add-mark: color-mix(in oklab, var(--positive) 32%, transparent);
    --del-mark: color-mix(in oklab, var(--destructive) 36%, transparent);
  }
  /* A new or deleted file is one color throughout, so it can be quieter. */
  .diff.whole {
    --add: color-mix(in oklab, var(--positive) 6%, transparent);
    --del: color-mix(in oklab, var(--destructive) 7%, transparent);
  }
  .diff.compact {
    font-size: calc(var(--code-size) - 0.5px);
    line-height: 1.55;
  }
  .body {
    padding-block: 4px;
  }
  .nowrap .body {
    overflow-x: auto;
  }
  .nowrap .lines {
    width: max-content;
    min-width: 100%;
  }
  .row,
  .cell {
    position: relative;
    display: grid;
    grid-template-columns: 3.1em 1.4em minmax(0, 1fr);
  }
  .nowrap .row {
    grid-template-columns: 3.1em 1.4em max-content;
  }
  .no {
    padding-right: 0.7em;
    text-align: right;
    font-family: var(--font-code);
    font-size: 0.88em;
    line-height: calc(1.6 / 0.88);
    font-variant-numeric: tabular-nums;
    color: color-mix(in oklab, var(--faint) 85%, transparent);
    user-select: none;
  }
  .compact .no {
    line-height: calc(1.55 / 0.88);
  }
  .first,
  .second {
    display: none;
  }
  @container (min-width: 620px) {
    .diff:not(.compact, .bare) .row:not(.pair) {
      grid-template-columns: 3.1em 3.1em 1.4em minmax(0, 1fr);
    }
    .diff.nowrap:not(.compact, .bare) .row:not(.pair) {
      grid-template-columns: 3.1em 3.1em 1.4em max-content;
    }
    .diff:not(.compact, .bare) .first,
    .diff:not(.compact, .bare) .second {
      display: block;
    }
    .diff:not(.compact) .single {
      display: none;
    }
  }
  .mentions .no {
    cursor: pointer;
  }
  .mentions .no:hover {
    color: var(--foreground);
  }
  .bare .no {
    display: none;
  }
  .bare .row:not(.pair) {
    grid-template-columns: 1.8em minmax(0, 1fr);
  }
  .bare .cell {
    grid-template-columns: minmax(0, 1fr);
    padding-left: 0.8em;
  }
  .sign {
    text-align: center;
    font-family: var(--font-code);
    user-select: none;
  }
  .added .sign {
    color: var(--positive);
  }
  .removed .sign {
    color: var(--destructive);
  }
  code {
    min-width: 0;
    padding-right: 12px;
    font-family: var(--font-code);
    font-variant-ligatures: none;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    tab-size: 2;
    color: var(--secondary-foreground);
  }
  .nowrap code {
    white-space: pre;
    overflow-wrap: normal;
  }
  code:empty::before {
    content: '\200b';
  }
  .added {
    background: var(--add);
  }
  .removed {
    background: var(--del);
  }
  .added .no {
    color: color-mix(in oklab, var(--positive) 60%, var(--faint));
  }
  .removed .no {
    color: color-mix(in oklab, var(--destructive) 60%, var(--faint));
  }
  .diff :global(mark) {
    border-radius: 2px;
    background: none;
    color: inherit;
    box-decoration-break: clone;
  }
  .added :global(mark) {
    background: var(--add-mark);
  }
  .removed :global(mark) {
    background: var(--del-mark);
  }
  .no.picked {
    color: var(--foreground);
    background: color-mix(in oklab, var(--ring) 45%, transparent);
  }
  .chosen::after,
  .cell:has(> .picked)::after {
    content: '';
    position: absolute;
    inset: 0;
    background: color-mix(in oklab, var(--ring) 11%, transparent);
    pointer-events: none;
  }
  .pair {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .cell {
    grid-template-columns: 3.1em minmax(0, 1fr);
  }
  .cell + .cell {
    border-left: 1px solid var(--border);
  }
  .void {
    background: repeating-linear-gradient(-45deg, transparent 0 5px, rgb(255 255 255 / 2.5%) 5px 6px);
  }
  .pop {
    position: absolute;
    z-index: 5;
    top: calc(100% + 4px);
    left: 3.4em;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 8px;
    font-family: var(--font-ui);
    white-space: nowrap;
  }
  .bar {
    display: flex;
    align-items: center;
    min-height: 28px;
    background: rgb(255 255 255 / 3%);
    color: var(--faint);
    font-size: calc(var(--ui-size) - 1px);
  }
  .bar:not(:first-child) {
    margin-top: 4px;
  }
  .bar:not(:last-child) {
    margin-bottom: 4px;
  }
  .compact .bar {
    min-height: 24px;
    font-size: calc(var(--ui-size) - 2px);
  }
  .fold {
    display: flex;
    align-items: center;
    align-self: stretch;
    gap: 8px;
    padding: 0 10px 0 14px;
    transition: color 120ms;
  }
  .fold:only-child {
    width: 100%;
  }
  .fold:not(:disabled):hover {
    color: var(--foreground);
  }
  .section {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-code);
    font-size: calc(var(--ui-size) - 2px);
  }
  .section.alone {
    padding-left: 14px;
  }
  .more {
    display: block;
    width: 100%;
    padding: 8px;
    color: var(--muted-foreground);
    font-size: calc(var(--ui-size) - 1px);
  }
  .more:hover {
    background: var(--accent);
    color: var(--foreground);
  }
  .note {
    padding: 14px 16px;
    font-size: var(--ui-size);
    color: var(--muted-foreground);
  }
  .note.text-destructive {
    color: var(--destructive);
  }
</style>
