<script lang="ts">
  import Minus from '@lucide/svelte/icons/minus'
  import Plus from '@lucide/svelte/icons/plus'
  import { onMount, tick, untrack } from 'svelte'
  import { Button, Input, Spinner } from '$lib/ui'
  import { databases } from '../state.svelte'
  import type { Session } from '../sessions.svelte'
  import type { SchemaDiagram } from 'common/interfaces/antares'
  import { layout, bounds, link, width, line, header, type Box } from './layout'
  import { message } from './helpers'
  let { session, schema }: { session: Session; schema: string } = $props()
  let data = $state.raw<SchemaDiagram>(),
    boxes = $state<Record<string, Box>>({}),
    busy = $state(false),
    error = $state(''),
    search = $state(''),
    zoom = $state(1),
    x = $state(0),
    y = $state(0),
    w = $state(0),
    h = $state(0),
    highlight = $state(''),
    saving = $state(false)
  let svg: SVGSVGElement, content: SVGGElement
  let drag: { id: number; name?: string; x: number; y: number; left: number; top: number } | undefined
  const offsets = $derived(
    new Map(
      data?.tables.map((t) => [
        t.name,
        new Map(t.fields.map((f, i) => [f.name, header + line * (i + 0.5)]))
      ])
    )
  )
  const visible = $derived(
    data?.tables.filter((t) => {
      const b = boxes[t.name]
      return (
        b &&
        (saving ||
          ((b.x + width) * zoom + x >= 0 &&
            b.x * zoom + x <= w &&
            (b.y + b.height) * zoom + y >= 0 &&
            b.y * zoom + y <= h))
      )
    }) ?? []
  )
  function fit() {
    const b = bounds(boxes)
    zoom = Math.min(1, w / b.w, h / b.h) || 1
    x = (w - b.w * zoom) / 2 - b.x * zoom
    y = (h - b.h * zoom) / 2 - b.y * zoom
  }
  async function read() {
    busy = true
    error = ''
    try {
      data = await session.ask<SchemaDiagram>('get-schema-diagram', { schema })
      boxes = layout(data)
      await tick()
      fit()
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
  onMount(() => {
    void read()
  })
  $effect(() => {
    if (w && h) untrack(fit)
  })
  function scale(factor: number, a = w / 2, b = h / 2) {
    const next = Math.min(4, Math.max(0.04, zoom * factor))
    x = a - ((a - x) * next) / zoom
    y = b - ((b - y) * next) / zoom
    zoom = next
  }
  function down(e: PointerEvent) {
    if (e.button !== 0) return
    const name = (e.target as Element).closest('[data-table]')?.getAttribute('data-table') ?? undefined
    if (name) highlight = name
    const box = name ? boxes[name] : { x, y }
    drag = { id: e.pointerId, name, x: e.clientX, y: e.clientY, left: box.x, top: box.y }
    ;(e.target as Element).setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    if (drag?.id !== e.pointerId) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (drag.name) {
      const b = boxes[drag.name]
      b.x = drag.left + dx / zoom
      b.y = drag.top + dy / zoom
    } else {
      x = drag.left + dx
      y = drag.top + dy
    }
  }
  function find() {
    const hits = data?.tables.filter((t) => t.name.toLowerCase().includes(search.toLowerCase())) ?? []
    const hit = hits[(hits.findIndex((t) => t.name === highlight) + 1) % hits.length]
    if (!hit) {
      error = 'No matching table.'
      return
    }
    error = ''
    highlight = hit.name
    const b = boxes[highlight]
    zoom = 1
    x = w / 2 - b.x - width / 2
    y = h / 2 - b.y - Math.min(b.height, h - 32) / 2
  }
  async function save(png: boolean) {
    saving = true
    error = ''
    try {
      await tick()
      const b = bounds(boxes)
      const clone = svg.cloneNode(false) as SVGSVGElement
      clone.removeAttribute('class')
      clone.removeAttribute('style')
      clone.setAttribute('viewBox', [b.x, b.y, b.w, b.h].join(' '))
      clone.setAttribute('width', String(b.w))
      clone.setAttribute('height', String(b.h))
      const group = content.cloneNode(true) as SVGGElement
      group.removeAttribute('transform')
      const colors = getComputedStyle(svg)
      for (const key of [
        'foreground',
        'muted-foreground',
        'background',
        'card',
        'border',
        'working',
        'selected',
        'positive',
        'faint',
        'sidebar'
      ])
        clone.style.setProperty('--' + key, colors.getPropertyValue('--' + key))
      clone.style.fontFamily = 'Geist Variable, Segoe UI, sans-serif'
      clone.style.background = 'var(--background)'
      clone.append(group)
      let url = URL.createObjectURL(
        new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' })
      )
      try {
        if (png) {
          const img = new Image()
          img.src = url
          await img.decode()
          const canvas = document.createElement('canvas')
          const ratio = Math.min(2, 8192 / Math.max(b.w, b.h))
          canvas.width = Math.ceil(b.w * ratio)
          canvas.height = Math.ceil(b.h * ratio)
          canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
          if (!blob) throw Error('Could not encode the diagram.')
          URL.revokeObjectURL(url)
          url = URL.createObjectURL(blob)
        }
        const a = document.createElement('a')
        a.download = schema + (png ? '.png' : '.svg')
        a.href = url
        a.click()
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 2000)
      }
    } catch (e) {
      error = message(e)
    } finally {
      saving = false
    }
  }
</script>

<div class="flex flex-wrap items-center gap-1 border-b p-2">
  <Input
    class="w-32"
    placeholder="Find table"
    bind:value={search}
    onkeydown={(e) => {
      if (e.key === 'Enter') find()
    }}
  />
  <Button variant="ghost" size="sm" onclick={find}>Find</Button>
  <Button
    variant="ghost"
    size="sm"
    disabled={!highlight}
    onclick={() => databases.openTable(session.id, highlight, schema)}>Open table</Button
  >
  <Button variant="ghost" size="icon-sm" onclick={() => scale(0.8)} aria-label="Zoom out" title="Zoom out"
    ><Minus /></Button
  >
  <Button variant="ghost" size="sm" onclick={fit}>Fit · {Math.round(zoom * 100)}%</Button>
  <Button variant="ghost" size="icon-sm" onclick={() => scale(1.25)} aria-label="Zoom in" title="Zoom in"
    ><Plus /></Button
  >
  <Button variant="ghost" size="sm" onclick={read} disabled={busy}>Auto layout</Button>
  <Button
    class="ml-auto"
    size="sm"
    variant="outline"
    disabled={saving || !data?.tables.length}
    onclick={() => save(false)}>SVG</Button
  >
  <Button
    size="sm"
    variant="outline"
    disabled={saving || !data?.tables.length}
    onclick={() => save(true)}>PNG</Button
  >
</div>
{#if error}<p class="p-2 text-destructive">{error}</p>{/if}
<div class="relative min-h-0 grow overflow-hidden bg-well" bind:clientWidth={w} bind:clientHeight={h}>
  {#if busy}<div class="absolute inset-0 grid place-items-center"><Spinner /></div>
  {:else if !data?.tables.length}<p
      class="absolute inset-0 grid place-items-center text-muted-foreground"
    >
      No tables to diagram.
    </p>{/if}
  <svg
    bind:this={svg}
    class="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
    role="application"
    aria-label="Schema diagram"
    onpointerdown={down}
    onpointermove={move}
    onlostpointercapture={() => (drag = undefined)}
    onwheel={(e) => {
      e.preventDefault()
      const rect = svg.getBoundingClientRect()
      scale(Math.exp(-e.deltaY * 0.0015), e.clientX - rect.left, e.clientY - rect.top)
    }}
  >
    <g bind:this={content} transform={'translate(' + x + ' ' + y + ') scale(' + zoom + ')'}>
      <defs
        ><marker
          id="table-arrow"
          viewBox="0 0 8 8"
          refX="8"
          refY="4"
          markerWidth="6"
          markerHeight="6"
          orient="auto"><path d="M0 0 L8 4 L0 8Z" fill="var(--working)" /></marker
        ></defs
      >
      {#each data?.relations ?? [] as r}<path
          d={link(r, boxes, offsets)}
          fill="none"
          stroke={highlight === r.table || highlight === r.refTable ? 'var(--working)' : 'var(--faint)'}
          stroke-width="1.5"
          marker-end="url(#table-arrow)"
          ><title>{r.table}.{r.field} → {r.refTable}.{r.refField}</title></path
        >{/each}
      {#each visible as t (t.name)}
        {const b = $derived(boxes[t.name])}
        <g
          transform={'translate(' + b.x + ' ' + b.y + ')'}
          data-table={t.name}
          role="button"
          tabindex="0"
          aria-label={'Open ' + t.name}
          onkeydown={(e) => {
            if (e.key === 'Enter') databases.openTable(session.id, t.name, schema)
          }}
          ondblclick={() => databases.openTable(session.id, t.name, schema)}
        >
          <rect
            {width}
            height={b.height}
            rx="7"
            fill="var(--card)"
            stroke={highlight === t.name ? 'var(--working)' : 'var(--border)'}
          />
          <text x="12" y="22" fill="var(--foreground)" font-size="14" font-weight="600"
            ><title>{t.name}</title>{t.name.length > 28 ? t.name.slice(0, 26) + '…' : t.name}</text
          >
          <path d={'M0 ' + header + ' H' + width} stroke="var(--border)" />
          {#each t.fields as field, i}
            <g transform={'translate(0 ' + (header + line * i + 16) + ')'} font-size="12"
              ><title>{field.name} · {field.type}</title>
              <text x="12" fill={field.key === 'pri' ? 'var(--positive)' : 'var(--foreground)'}
                >{field.key === 'pri' ? '◆ ' : ''}{field.name.length > 19
                  ? field.name.slice(0, 17) + '…'
                  : field.name}</text
              >
              <text x={width - 10} text-anchor="end" fill="var(--muted-foreground)"
                >{field.type.slice(0, 12)}</text
              ></g
            >
          {/each}</g
        >{/each}</g
    ></svg
  >
</div>
