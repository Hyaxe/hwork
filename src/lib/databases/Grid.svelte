<script lang="ts">
  import FitWidth from '@lucide/svelte/icons/move-horizontal'
  import Copy from '@lucide/svelte/icons/copy'
  import { tick, untrack, type Snippet } from 'svelte'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowRight from '@lucide/svelte/icons/arrow-up-right'
  import { ContextMenu, Button } from '$lib/ui'
  import X from '@lucide/svelte/icons/x'
  import { panel } from '$lib/ui/motion'
  import CellDetail from './CellDetail.svelte'
  import KeyIcon from './KeyIcon.svelte'
  import { chosen, display, glyph, measure, tone, type Mark, type Place } from './grid'
  import { databases } from './state.svelte'
  import { parseValue, show, serialize } from './sql'
  import type { ForeignKey, GridColumn, Row, Scalar, Sort } from './types'

  const HEAD = 34
  const ROW = 28

  let {
    connection = '',
    hidden = [],
    oninsert,
    offset = 0,
    columns,
    rows,
    label,
    memory,
    sort = null,
    selected = $bindable(new Set()),
    mark,
    editable = false,
    added = 0,
    onsort,
    onedit,
    onerase,
    onend,
    onfollow,
    menu,
    header
  }: {
    connection?: string
    hidden?: string[]
    oninsert?: () => Row | undefined
    offset?: number
    columns: GridColumn[]
    rows: Row[]
    label: string
    /** Scroll position that outlives the component. */
    memory: { top: number; left: number }
    sort?: Sort
    selected?: Set<Row>
    mark?: (row: Row) => Mark | undefined
    editable?: boolean
    /** Unsaved new rows at the top, which have no number yet. */
    added?: number
    onsort?: (sort: Sort) => void
    onedit?: (row: Row, column: number, value: Scalar) => void
    onerase?: (rows: Row[]) => void
    onend?: () => void
    onfollow?: (key: ForeignKey, value: Scalar) => void
    menu?: Snippet<[Place]>
    header?: Snippet<[number]>
  } = $props()

  let scroller = $state<HTMLElement>()
  let height = $state(0)
  let width = $state(0)
  let top = $state(0)
  let left = $state(0)
  let active = $state<{ r: number; c: number } | null>(null)
  let anchor = 0
  let editing = $state<{ r: number; c: number; text: string } | null>(null)
  let detail = $state<{ r: number; c: number } | null>(null)
  let detailRow = $state.raw<Row>()
  let detailBox = $state<HTMLDialogElement>()
  let target = $state<'cell' | 'head'>('cell')
  let headColumn = $state(0)
  let resizing = $state(false)

  const signature = $derived(columns.map((c) => c.name).join('\u0000'))
  let widths = $state<number[]>([])
  let measured = ''
  $effect.pre(() => {
    const key = signature
    const some = rows.length > 0
    untrack(() => {
      if (measured === key + some) return
      measured = key + some
      const kept = chosen.get(label) ?? {}
      widths = measure(columns, rows).map((w, i) => kept[columns[i].name] ?? w)
    })
  })

  const tones = $derived(columns.map((column, i) => tone(column, i, rows)))
  const gutter = $derived(Math.max(44, String(rows.length).length * 8 + 24))
  const starts = $derived.by(() => {
    let at = gutter
    return columns.map((_, i) => {
      const start = at
      if (!hidden.includes(columns[i].name)) at += widths[i] ?? 100
      return start
    })
  })
  const total = $derived(
    (starts.at(-1) ?? gutter) +
      (hidden.includes(columns.at(-1)?.name ?? '') ? 0 : (widths[columns.length - 1] ?? 0))
  )
  const first = $derived(Math.max(0, Math.floor(top / ROW) - 6))
  const last = $derived(Math.min(rows.length, Math.ceil((top + height) / ROW) + 6))
  const visible = $derived(rows.slice(first, last))
  const shown = $derived.by(() => {
    const list: number[] = []
    for (let i = 0; i < columns.length; i++)
      if (
        !hidden.includes(columns[i].name) &&
        starts[i] + (widths[i] ?? 100) >= left - 200 &&
        starts[i] <= left + width + 200
      )
        list.push(i)
    return list
  })

  $effect(() => {
    if (!scroller) return
    const { top: y, left: x } = untrack(() => memory)
    scroller.scrollTop = y
    scroller.scrollLeft = x
  })
  $effect(() => {
    if (onend && height && rows.length && last >= rows.length - 30) untrack(() => onend?.())
  })
  $effect(() => {
    if (active && active.r >= rows.length)
      active = rows.length ? { r: rows.length - 1, c: active.c } : null
  })

  const valueAt = (row: Row, c: number, m = mark?.(row)): Scalar | undefined =>
    m?.values && c in m.values ? m.values[c] : row[c]
  const place = $derived.by<Place | null>(() => {
    const row = active && rows[active.r]
    if (!row || !active) return null
    const c = Math.min(active.c, columns.length - 1)
    return {
      row,
      column: c,
      value: valueAt(row, c),
      rows: selected.has(row) ? rows.filter((r) => selected.has(r)) : [row]
    }
  })

  const canEdit = (r: number, c: number) => {
    const row = rows[r]
    if (!editable || !row || !columns[c] || columns[c].generated) return false
    const m = mark?.(row)
    return m?.state !== 'deleted'
  }

  export function reset() {
    active = null
    if (scroller) scroller.scrollTop = 0
  }
  function reveal(r: number, c: number) {
    if (!scroller) return
    const y = r * ROW
    const view = scroller.clientHeight - HEAD
    if (y < scroller.scrollTop) scroller.scrollTop = y
    else if (y + ROW > scroller.scrollTop + view) scroller.scrollTop = y + ROW - view
    const x = starts[c]
    const w = widths[c]
    if (x - gutter < scroller.scrollLeft) scroller.scrollLeft = x - gutter
    else if (x + w > scroller.scrollLeft + scroller.clientWidth)
      scroller.scrollLeft = Math.min(x - gutter, x + w - scroller.clientWidth)
    top = scroller.scrollTop
    left = scroller.scrollLeft
  }
  function moveTo(r: number, c: number, extend = false) {
    r = Math.max(0, Math.min(rows.length - 1, r))
    c = Math.max(0, Math.min(columns.length - 1, c))
    if (hidden.includes(columns[c]?.name)) {
      const dir = c < (active?.c ?? 0) ? -1 : 1
      while (columns[c] && hidden.includes(columns[c].name)) c += dir
      if (!columns[c]) c = active?.c ?? columns.findIndex((column) => !hidden.includes(column.name))
    }
    if (extend) selectRange(anchor, r)
    else {
      anchor = r
      if (selected.size) selected = new Set()
    }
    active = { r, c }
    reveal(r, c)
  }
  function selectRange(from: number, to: number) {
    selected = new Set(rows.slice(Math.min(from, to), Math.max(from, to) + 1))
  }
  function pickRow(r: number, event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
    if (event.shiftKey) selectRange(anchor, r)
    else if (event.ctrlKey || event.metaKey) {
      const next = new Set(selected)
      if (!next.delete(rows[r])) next.add(rows[r])
      selected = next
      anchor = r
    } else {
      selected = selected.size === 1 && selected.has(rows[r]) ? new Set() : new Set([rows[r]])
      anchor = r
    }
    active = { r, c: active?.c ?? 0 }
  }

  /* ----- Editing ----- */

  export async function edit(r: number, c: number, text?: string) {
    if (!canEdit(r, c)) return showDetail(r, c)
    const value = valueAt(rows[r], c)
    if (value instanceof Uint8Array) return showDetail(r, c)
    if (
      columns[c].foreign ||
      columns[c].enumValues ||
      ['boolean', 'binary', 'date', 'json'].includes(columns[c].kind)
    )
      return showDetail(r, c)
    const current = value === null || value === undefined ? '' : show(value)
    if (text === undefined && (current.length > 120 || current.includes('\n'))) return showDetail(r, c)
    reveal(r, c)
    active = { r, c }
    editing = { r, c, text: text ?? current }
    await tick()
    const input = scroller?.querySelector<HTMLInputElement>('[data-cell-input]')
    input?.focus()
    if (text === undefined) input?.select()
  }
  function commit(step?: { r: number; c: number }) {
    if (!editing) return
    const { r, c, text } = editing
    const before = valueAt(rows[r], c)
    const same = text === (before === null || before === undefined ? '' : show(before))
    editing = null
    if (!same) onedit?.(rows[r], c, parseValue(text, columns[c].kind))
    scroller?.focus({ preventScroll: true })
    if (step) moveTo(r + step.r, c + step.c)
  }
  async function showDetail(r: number, c: number) {
    reveal(r, c)
    active = { r, c }
    await tick()
    detailRow = rows[r]
    detail = { r, c }
    await tick()
    const input = detailBox?.querySelector<HTMLElement>('textarea,input,button[role=combobox]')
    ;(input ?? detailBox)?.focus()
  }
  function closeDetail() {
    detail = null
    scroller?.focus({ preventScroll: true })
  }
  $effect(() => {
    if (detail && rows[detail.r] !== detailRow) detail = null
  })
  /** Opens a row that was just added. */
  export async function startRow(row: Row) {
    await tick()
    const r = rows.indexOf(row)
    if (r < 0) return
    const c = columns.findIndex(
      (column) => !column.primary && !column.generated && !hidden.includes(column.name)
    )
    moveTo(r, Math.max(0, c))
    await tick()
    void edit(r, Math.max(0, c))
  }

  function copy() {
    if (selected.size) {
      const list = rows.filter((r) => selected.has(r))
      const values = list.map((row) => columns.map((_, c) => valueAt(row, c) ?? null))
      void databases.copy(
        serialize('tsv', [], values, 'sqlite'),
        list.length === 1 ? 'Copied 1 row' : 'Copied ' + list.length + ' rows'
      )
    } else if (place)
      void databases.copy(
        place.value === undefined || place.value === null ? '' : show(place.value),
        'Copied value'
      )
  }

  /* ----- Input ----- */

  function locateCell(event: Event) {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-r]')
    if (!element) return null
    return {
      r: Number(element.dataset.r),
      c: element.dataset.c === undefined ? -1 : Number(element.dataset.c)
    }
  }
  function down(event: PointerEvent) {
    if (event.button || (event.target as HTMLElement).closest('input, button')) return
    const at = locateCell(event)
    if (!at) return
    if (editing) commit()
    scroller?.focus({ preventScroll: true })
    if (at.c < 0) {
      pickRow(at.r, event)
      const move = (e: PointerEvent) => {
        const over = (e.target as HTMLElement).closest?.<HTMLElement>('[data-r]')
        if (over && Number(over.dataset.r) !== anchor) selectRange(anchor, Number(over.dataset.r))
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), {
        once: true
      })
    } else if (event.shiftKey || event.ctrlKey || event.metaKey) pickRow(at.r, event)
    else moveTo(at.r, at.c)
  }
  function context(event: MouseEvent) {
    const head = (event.target as HTMLElement).closest<HTMLElement>('[data-head]')
    if (head) {
      target = 'head'
      headColumn = Number(head.dataset.head)
      return
    }
    target = 'cell'
    const at = locateCell(event)
    if (!at) return event.stopPropagation()
    if (!selected.has(rows[at.r]) && selected.size) selected = new Set()
    active = { r: at.r, c: at.c < 0 ? (active?.c ?? 0) : at.c }
    if (at.c < 0 && !selected.size) selected = new Set([rows[at.r]])
  }
  function paste(event: ClipboardEvent) {
    if (!editable || editing || !active || !event.clipboardData) return
    event.preventDefault()
    const { r, c } = active
    const visible = columns.map((_, i) => i).filter((i) => i >= c && !hidden.includes(columns[i].name))
    const lines = event.clipboardData
      .getData('text/plain')
      .replace(/\r\n/g, '\n')
      .replace(/\n$/, '')
      .split('\n')
    const targets = rows.slice(r, r + lines.length)
    for (const [i, line] of lines.entries()) {
      const row = targets[i] ?? oninsert?.()
      if (!row || mark?.(row)?.state === 'deleted') continue
      for (const [j, value] of line.split('\t').entries()) {
        const index = visible[j],
          col = columns[index]
        if (!col || col.generated || col.kind === 'binary') continue
        onedit?.(row, index, value === 'NULL' ? null : parseValue(value, col.kind))
      }
    }
  }
  function key(event: KeyboardEvent) {
    if ((event.target as HTMLElement).closest('input, textarea') || !rows.length || event.altKey) return
    const mod = event.ctrlKey || event.metaKey
    const { r, c } = active ?? { r: 0, c: 0 }
    const page = Math.max(1, Math.floor(height / ROW) - 2)
    const moves: Record<string, [number, number]> = {
      ArrowUp: [mod ? 0 : r - 1, c],
      ArrowDown: [mod ? rows.length - 1 : r + 1, c],
      ArrowLeft: [r, mod ? 0 : c - 1],
      ArrowRight: [r, mod ? columns.length - 1 : c + 1],
      PageUp: [r - page, c],
      PageDown: [r + page, c],
      Home: [mod ? 0 : r, 0],
      End: [mod ? rows.length - 1 : r, columns.length - 1],
      Tab: [r, c + (event.shiftKey ? -1 : 1)]
    }
    const to = moves[event.key]
    if (to) {
      if (event.key === 'Tab' && (to[1] < 0 || to[1] >= columns.length)) return
      moveTo(...to, event.shiftKey && to[0] !== r)
    } else if (mod && event.key.toLowerCase() === 'c') copy()
    else if (mod && event.key.toLowerCase() === 'a') selected = new Set(rows)
    else if (event.key === 'Escape' && (selected.size || active)) {
      selected = new Set()
      active = null
    } else if (event.key === ' ' && event.shiftKey)
      pickRow(r, { shiftKey: false, ctrlKey: true, metaKey: false })
    else if (event.key === ' ') void showDetail(r, c)
    else if ((event.key === 'Enter' || event.key === 'F2') && !mod) void edit(r, c)
    else if (event.key === 'Delete' && editable && place) {
      if (selected.size) onerase?.(place.rows.length ? rows.filter((x) => selected.has(x)) : [])
      else if (canEdit(r, c)) onedit?.(rows[r], c, null)
    } else if (event.key.length === 1 && !mod && canEdit(r, c)) void edit(r, c, event.key)
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  function resize(event: PointerEvent, c: number) {
    event.preventDefault()
    event.stopPropagation()
    const from = event.clientX
    const initial = widths[c]
    // The overlay waits for movement, or it would swallow the double click.
    const move = (e: PointerEvent) => {
      if (e.clientX === from && !resizing) return
      resizing = true
      widths[c] = Math.max(48, Math.min(900, initial + e.clientX - from))
    }
    const end = () => {
      resizing = false
      window.removeEventListener('pointermove', move)
      keep(c)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end, { once: true })
  }
  function keep(c: number) {
    chosen.set(label, { ...chosen.get(label), [columns[c].name]: widths[c] })
  }
  function fit(c: number) {
    let length = columns[c].name.length + 4
    for (const row of rows.slice(0, 500))
      length = Math.max(length, display(valueAt(row, c), columns[c].kind).length)
    widths[c] = Math.min(720, Math.round(length * glyph() + 28))
    keep(c)
  }
  const cycle = (c: number): Sort =>
    sort?.column !== c ? { column: c, desc: false } : sort.desc ? null : { column: c, desc: true }
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <!-- svelte-ignore a11y_interactive_supports_focus -->
      <div
        {...props}
        bind:this={scroller}
        bind:clientHeight={height}
        bind:clientWidth={width}
        role="grid"
        aria-label={label}
        aria-rowcount={rows.length + 1}
        aria-colcount={columns.length}
        aria-multiselectable="true"
        tabindex="0"
        data-grid
        onpaste={paste}
        class="group/grid relative h-full min-h-0 overflow-auto bg-background font-mono text-xs outline-none select-none"
        onscroll={() => {
          if (!scroller?.clientHeight) return
          top = memory.top = scroller.scrollTop
          left = memory.left = scroller.scrollLeft
        }}
        onpointerdown={down}
        ondblclick={(e) => {
          const at = locateCell(e)
          if (at && at.c >= 0) void edit(at.r, at.c)
        }}
        oncontextmenucapture={context}
        onkeydown={key}
      >
        <div
          class="relative"
          style:width="{Math.max(total, width)}px"
          style:height="{HEAD + rows.length * ROW}px"
        >
          <div
            role="row"
            class="sticky top-0 z-20 border-b bg-background"
            style:height="{HEAD}px"
            style:width="{Math.max(total, width)}px"
          >
            <button
              class="sticky left-0 z-10 block h-full border-r bg-background text-center text-faint hover:text-foreground"
              style:width="{gutter}px"
              aria-label={selected.size === rows.length ? 'Clear selection' : 'Select all rows'}
              title="Select all rows (Ctrl A)"
              onclick={() => {
                selected = selected.size === rows.length ? new Set() : new Set(rows)
                scroller?.focus({ preventScroll: true })
              }}>#</button
            >
            {#each shown as c (c)}
              {const column = $derived(columns[c])}
              {const sorted = $derived(sort?.column === c)}
              <div
                role="columnheader"
                aria-sort={sorted ? (sort?.desc ? 'descending' : 'ascending') : 'none'}
                aria-colindex={c + 1}
                data-head={c}
                class="absolute top-0 h-full"
                style:left="{starts[c]}px"
                style:width="{widths[c]}px"
              >
                <button
                  class={[
                    'flex h-full w-full min-w-0 items-center gap-1.5 px-2.5 text-left font-medium text-foreground',
                    column.kind === 'number' && 'flex-row-reverse'
                  ]}
                  title={column.name +
                    (column.type ? ' · ' + column.type.toLowerCase() : '') +
                    (onsort ? '\nClick to sort' : '')}
                  onclick={() => onsort?.(cycle(c))}
                >
                  <KeyIcon {column} />
                  <span class="truncate">{column.name}</span>
                  {#if sorted}{#if sort?.desc}<ArrowDown
                        class="size-3 text-foreground"
                      />{:else}<ArrowUp class="size-3 text-foreground" />{/if}{/if}
                </button>
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize after:absolute after:inset-y-2 after:left-1/2 after:w-px after:bg-border hover:after:inset-y-0 hover:after:bg-ring"
                  title="Drag to resize, double-click to fit"
                  onpointerdown={(e) => resize(e, c)}
                  ondblclick={(e) => {
                    e.stopPropagation()
                    fit(c)
                  }}
                ></div>
              </div>
            {/each}
          </div>

          {#each visible as row, i (first + i)}
            {const r = $derived(first + i)}
            {const m = $derived(mark?.(row))}
            {const picked = $derived(selected.has(row))}
            <div
              role="row"
              aria-rowindex={r + 2}
              aria-selected={picked}
              data-state={m?.state}
              class={[
                'group/row absolute left-0 border-b border-border/50',
                m?.state === 'new'
                  ? 'bg-positive/8'
                  : m?.state === 'deleted'
                    ? 'bg-destructive/10'
                    : '',
                picked ? 'bg-working/18' : 'hover:bg-muted'
              ]}
              style:height="{ROW}px"
              style:width="{Math.max(total, width)}px"
              style:top="{HEAD + r * ROW}px"
            >
              <div
                data-r={r}
                role="rowheader"
                title={m?.error}
                class={[
                  'sticky left-0 z-10 flex h-full items-center justify-end border-r bg-background px-2.5 tabular',
                  m?.error
                    ? 'text-destructive'
                    : m?.state === 'new'
                      ? 'text-positive'
                      : m?.state === 'deleted'
                        ? 'text-destructive'
                        : m
                          ? 'text-waiting'
                          : picked
                            ? 'text-foreground'
                            : 'text-faint'
                ]}
                style:width="{gutter}px"
              >
                {m?.error
                  ? '!'
                  : m?.state === 'new'
                    ? '+'
                    : m?.state === 'deleted'
                      ? '−'
                      : offset + r + 1 - added}
              </div>
              {#each shown as c (c)}
                {const column = $derived(columns[c])}
                {const value = $derived(valueAt(row, c, m))}
                {const on = $derived(active?.r === r && active.c === c)}
                {const changed = $derived(m?.state === 'changed' && m.values && c in m.values)}
                <!-- svelte-ignore a11y_interactive_supports_focus -->
                <div
                  role="gridcell"
                  aria-colindex={c + 1}
                  data-r={r}
                  data-c={c}
                  class={[
                    'absolute top-0 flex h-full items-center px-2.5',
                    column.kind === 'number' && 'justify-end tabular',
                    changed && 'bg-waiting/16',
                    on &&
                      'shadow-[inset_0_0_0_1px_var(--input)] group-focus-within/grid:shadow-[inset_0_0_0_1.5px_var(--ring)]'
                  ]}
                  style:left="{starts[c]}px"
                  style:width="{widths[c]}px"
                >
                  {#if editing?.r === r && editing.c === c}
                    <input
                      data-cell-input
                      bind:value={editing.text}
                      aria-label="Edit {column.name}"
                      class={[
                        'absolute inset-0 z-20 bg-well px-2.5 text-foreground shadow-[inset_0_0_0_1.5px_var(--ring)] outline-none select-text',
                        column.kind === 'number' && 'text-right'
                      ]}
                      onblur={() => commit()}
                      onkeydown={(e) => {
                        if (e.key === 'Enter') commit({ r: 1, c: 0 })
                        else if (e.key === 'Tab') commit({ r: 0, c: e.shiftKey ? -1 : 1 })
                        else if (e.key === 'Escape') {
                          editing = null
                          scroller?.focus({ preventScroll: true })
                        } else return
                        e.preventDefault()
                        e.stopPropagation()
                      }}
                    />
                  {:else}
                    <span
                      class={[
                        'truncate',
                        value === null || value === undefined
                          ? 'text-faint'
                          : tones[c],
                        m?.state === 'deleted' && 'line-through opacity-60'
                      ]}>{display(value, column.kind)}</span
                    >
                    {#if column.foreign && onfollow && value !== null && value !== undefined}
                      <button
                        class={[
                          'absolute top-1 grid size-5 place-items-center rounded-sm bg-popover text-muted-foreground opacity-0 group-hover/row:opacity-100 hover:text-foreground focus-visible:opacity-100',
                          column.kind === 'number' ? 'left-1' : 'right-1',
                          on && 'opacity-100'
                        ]}
                        tabindex="-1"
                        aria-label="Open {column.foreign.table} {value}"
                        title="Open in {column.foreign.table}"
                        onclick={() => onfollow?.(column.foreign!, value)}
                        ><ArrowRight class="size-3" /></button
                      >
                    {/if}
                  {/if}
                </div>
              {/each}
            </div>
          {/each}
        </div>
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content class="w-60">
    {#if target === 'head'}
      <ContextMenu.Item onSelect={() => onsort?.({ column: headColumn, desc: false })}
        ><ArrowUp />Sort ascending</ContextMenu.Item
      >
      <ContextMenu.Item onSelect={() => onsort?.({ column: headColumn, desc: true })}
        ><ArrowDown />Sort descending</ContextMenu.Item
      >
      {#if sort}<ContextMenu.Item onSelect={() => onsort?.(null)}
          ><X />Clear sorting</ContextMenu.Item
        >{/if}
      <ContextMenu.Separator />
      {@render header?.(headColumn)}
      <ContextMenu.Item onSelect={() => fit(headColumn)}
        ><FitWidth />Fit width to content</ContextMenu.Item
      >
      <ContextMenu.Item onSelect={() => databases.copy(columns[headColumn].name, 'Copied name')}
        ><Copy />Copy column name</ContextMenu.Item
      >
    {:else if place}
      {@render menu?.(place)}
    {/if}
  </ContextMenu.Content>
</ContextMenu.Root>
{#if resizing}<div class="fixed inset-0 z-50 cursor-col-resize"></div>{/if}

{#if detail && rows[detail.r]}
  {const { r, c } = $derived(detail)}
  <dialog
    open
    data-state="open"
    bind:this={detailBox}
    transition:panel={{ side: 'right' }}
    aria-label="Cell details"
    class="absolute inset-y-0 right-0 left-auto z-30 m-0 h-full max-h-full w-[min(440px,90%)] overflow-auto border-l bg-background text-foreground shadow-xl"
    onkeydown={(e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeDetail()
      }
    }}
  >
    <div class="flex items-center justify-between border-b px-3 py-1 text-xs text-muted-foreground">
      {r < added ? 'New row' : 'Row ' + (offset + r + 1 - added)}
      <Button variant="ghost" size="icon-sm" aria-label="Close cell details" onclick={closeDetail}
        ><X /></Button
      >
    </div>
    {#key detail}
      <CellDetail
        {connection}
        column={columns[c]}
        value={valueAt(rows[r], c)}
        editable={canEdit(r, c)}
        onsave={(value) => {
          onedit?.(rows[r], c, value)
          closeDetail()
        }}
      />
    {/key}
  </dialog>
{/if}
