<script lang="ts">
  import {
    suggestChart,
    chartTypeUnavailable,
    changeChartType,
    isNumericField
  } from 'common/libs/charts/chartConfig'
  import { CHART_TYPES, type ChartType } from 'common/interfaces/charts'
  import { Select } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { show } from '../sql'
  import type { GridColumn, Row } from '../types'
  let { rows, columns }: { rows: Row[]; columns: GridColumn[] } = $props()
  const sample = $derived(
    rows.slice(0, 500).map((row) => Object.fromEntries(columns.map((c, i) => [c.name, row[i]])))
  )
  const guess = $derived(suggestChart(columns, sample))
  const types = $derived(CHART_TYPES.filter((t) => !chartTypeUnavailable(t, columns, sample)))
  let selected = $state<ChartType>()
  let x = $state(''),
    y = $state('')
  const type = $derived(selected ?? guess?.type ?? 'bar')
  const config = $derived(guess && changeChartType(guess, type, columns, sample))
  const numeric = $derived(
    columns.filter((c) =>
      isNumericField(
        c,
        sample.map((r) => r[c.name])
      )
    )
  )
  const axis = $derived(x || config?.x || ''),
    measure = $derived(y || config?.y[0] || numeric[0]?.name)
  const points = $derived(
    sample.flatMap((row, i) =>
      row[measure] != null && Number.isFinite(Number(row[measure]))
        ? [
            {
              label: show(row[axis]),
              value: Number(row[measure]),
              x: type === 'scatter' ? Number(row[axis]) : i
            }
          ]
        : []
    )
  )
  const low = $derived(Math.min(0, ...points.map((p) => p.value))),
    high = $derived(Math.max(0, ...points.map((p) => p.value)))
  const left = $derived(Math.min(...points.map((p) => p.x))),
    right = $derived(Math.max(...points.map((p) => p.x)))
  const px = (v: number) => 80 + (660 * (v - left)) / (right - left || 1)
  const py = (v: number) => 215 - (190 * (v - low)) / (high - low || 1)
  const total = $derived(points.reduce((sum, p) => sum + Math.abs(p.value), 0))
  const palette = [
    'var(--working)',
    'var(--positive)',
    'var(--waiting)',
    'var(--destructive)',
    'var(--foreground)',
    'var(--faint)',
    'var(--muted-foreground)'
  ]
  const options = (fields: GridColumn[]) => fields.map((c) => ({ label: c.name, value: c.name }))
</script>

<div in:fade class="flex min-h-0 grow flex-col gap-3 overflow-auto p-3 text-xs text-muted-foreground">
  {#if !config || !types.length}<p class="m-auto">
      Select a numeric measure and a label to draw a chart.
    </p>
  {:else}
    <div class="flex flex-wrap items-center gap-2">
      <Select
        class="h-7 w-28"
        aria-label="Chart type"
        options={types.map((t) => ({
          label: t === 'kpi' ? 'Value' : t[0].toUpperCase() + t.slice(1),
          value: t
        }))}
        bind:value={
          () => type,
          (v) => {
            selected = v as ChartType
            x = ''
            y = ''
          }
        }
      />
      {#if type !== 'kpi'}<Select
          class="h-7 max-w-44"
          aria-label="X axis"
          options={options(type === 'scatter' ? numeric : columns)}
          bind:value={() => axis, (v) => (x = v)}
        />{/if}
      <Select
        class="h-7 max-w-44"
        aria-label="Measure"
        options={options(numeric)}
        bind:value={() => measure, (v) => (y = v)}
      />
      {#if rows.length > 500}<span in:fade>First 500 rows</span>{/if}
    </div>
    {#if type === 'kpi'}<p in:fade class="m-auto text-3xl text-foreground tabular">
        {show(sample[0][measure])}
      </p>
    {:else if type === 'pie'}
      <div in:fade class="m-auto flex items-center gap-6">
        <svg viewBox="0 0 100 100" class="size-48 -rotate-90" aria-label={measure}>
          {#each points as p, i (i)}
            <circle
              cx="50"
              cy="50"
              r="35"
              fill="none"
              stroke={palette[i % 7]}
              stroke-width="26"
              pathLength="100"
              stroke-dasharray={(100 * Math.abs(p.value)) / (total || 1) + ' 100'}
              stroke-dashoffset={(-100 *
                points.slice(0, i).reduce((s, p) => s + Math.abs(p.value), 0)) /
                (total || 1)}
            />
          {/each}
        </svg>
        <div>
          {#each points as p, i (i)}<p class="py-1" style:color={palette[i % 7]}>
              {p.label} · {p.value}
            </p>{/each}
        </div>
      </div>
    {:else}
      <svg
        in:fade
        class="min-h-48 w-full grow"
        viewBox="0 0 800 250"
        role="img"
        aria-label={measure + ' by ' + axis}
      >
        {#each [low, (high + low) / 2, high] as n, i (i)}
          <path d={'M68 ' + py(n) + ' H760'} stroke="var(--border)" />
          <text x="60" y={py(n) + 4} text-anchor="end" fill="currentColor"
            >{n.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 2 })}</text
          >
        {/each}
        {#if type === 'line'}<polyline
            in:fade
            fill="none"
            stroke="var(--working)"
            stroke-width="2"
            points={points.map((p) => px(p.x) + ',' + py(p.value)).join(' ')}
          />{/if}
        {#each points as p, i (i)}
          {const w = $derived(Math.min(32, 500 / points.length))}
          <g fill="var(--working)">
            <title>{p.label} · {p.value}</title>
            {#if type === 'bar'}<rect
                x={px(p.x) - w / 2}
                y={Math.min(py(0), py(p.value))}
                width={w}
                height={Math.abs(py(0) - py(p.value))}
                rx="2"
              />
            {:else}<circle cx={px(p.x)} cy={py(p.value)} r="3" />{/if}
            {#if i % Math.ceil(points.length / 8) === 0}<text
                x={px(p.x)}
                y="238"
                fill="currentColor"
                text-anchor="middle">{p.label.slice(0, 12)}</text
              >{/if}
          </g>
        {/each}
      </svg>
    {/if}
  {/if}
</div>
