<script lang="ts">
  import Info from '@lucide/svelte/icons/info'
  import { Button, Skeleton, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { providerMarks, providerNames } from '$lib/app/format'
  import Segments from './Segments.svelte'
  import PixelBar from './PixelBar.svelte'
  import ShareBar from './ShareBar.svelte'
  import UsageChart from './UsageChart.svelte'
  import {
    amount,
    colorOf,
    costSegments,
    count,
    percent,
    plain,
    points,
    slotLabel,
    speedSegments,
    tokens,
    tokenSegments,
    usd,
    type Metric
  } from './usage'
  import { periods, usage } from './usageView.svelte'

  type Group = 'models' | 'time' | 'projects' | 'threads'
  const metric = $derived<Metric>(usage.choices.view === 'cost' ? 'cost' : 'tokens')
  const report = $derived(usage.report)
  const total = $derived(report?.total)
  const hourly = $derived(usage.shown.days === 1)
  const period = $derived(periods.find((p) => p.value === usage.shown.days)?.name ?? '')
  const data = $derived(report ? points(report, metric) : [])

  let chosen = $state<Group>('models')
  const groups = $derived<{ value: Group; label: string }[]>([
    { value: 'models', label: 'Model' },
    { value: 'time', label: hourly ? 'Hour' : 'Day' },
    { value: 'projects', label: 'Project' },
    ...(usage.shown.scope === 'hwork' ? [{ value: 'threads' as const, label: 'Thread' }] : [])
  ])
  const group = $derived(groups.some((g) => g.value === chosen) ? chosen : 'models')

  const by = <T extends { cost: number; tokens: number }>(rows: T[]) =>
    rows.toSorted((a, b) => b[metric] - a[metric] || b.tokens - a.tokens)
  const share = (value: number) => (total?.[metric] ? value / total[metric] : 0)
  const providers = $derived(by(report?.providers ?? []))
  const change = $derived.by(() => {
    const before = report?.previous[metric] ?? 0
    if (!usage.shown.days || !before || !total) return null
    return Math.round((total[metric] / before - 1) * 100)
  })
  const unpriced = $derived(total?.tokens ? total.unpricedTokens / total.tokens : 0)
  const premium = $derived(
    total && total.speeds.premium > 0.005 ? usd(total.speeds.premium) + ' extra for speed' : undefined
  )

  const cached = $derived(
    total ? total.cacheRead / Math.max(1, total.cacheRead + total.cacheWrite + total.input) : 0
  )
  /** The provider under the pointer comes forward in the chart. */
  let focus = $state<number | null>(null)

  const all = 25
  let whole = $state(false)
  $effect(() => {
    group
    whole = false
  })
  type Line = {
    key: string
    label: string
    title?: string
    mark?: string
    color: string
    cost: number
    tokens: number
    unpriced: number
    priced: number
    open?: () => void
  }
  const lines = $derived.by<Line[]>(() => {
    if (!report || group === 'time') return []
    if (group === 'models')
      return by(report.models).map((row) => ({
        ...row,
        key: row.provider + ':' + row.model,
        label: row.model,
        title: providerNames[row.provider],
        mark: providerMarks[row.provider],
        color: colorOf(row.provider),
        open: () => (usage.model = { provider: row.provider, model: row.model })
      }))
    const color = 'var(--muted-foreground)'
    if (group === 'projects')
      return by(report.projects).map((row) => ({
        ...row,
        key: row.folder,
        label: row.folder ? app.projectName(row.folder) : 'No project',
        title: row.folder,
        color
      }))
    return by(report.threads).map((row) => ({
      ...row,
      key: row.id,
      label: row.title,
      title: row.folder && app.projectName(row.folder),
      color,
      open: () => {
        app.settingsPage = null
        app.open(row.id)
      }
    }))
  })
  const slots = $derived(
    report && group === 'time'
      ? (hourly ? report.hours : report.days).filter((slot) => slot.tokens || slot.cost).toReversed()
      : []
  )
  const rows = $derived(group === 'time' ? slots.length : lines.length)
  const top = $derived(Math.max(1e-9, ...lines.map((line) => line[metric])))
</script>

<div id="spend">
  {#if usage.error}
    <div transition:slide class="overflow-hidden">
      <p class="mb-4 flex items-center gap-3 rounded-xl border px-5 py-3 text-sm" role="alert">
        {usage.error}<Button variant="outline" size="sm" class="ml-auto" onclick={() => usage.load()}
          >Try again</Button
        >
      </p>
    </div>
  {/if}

  {#if !report || !total}
    {#if !usage.error}
      <div class="grid gap-4" role="status" aria-label="Loading usage">
        <Skeleton class="h-96 rounded-xl" />
        <Skeleton class="h-24 rounded-xl" />
      </div>
    {/if}
  {:else if !total.turns}
    <p
      in:fade
      class="rounded-xl border border-dashed px-5 py-12 text-center text-sm text-muted-foreground"
    >
      {usage.reading?.reading
        ? 'Nothing found yet. The numbers appear while the sessions are read.'
        : 'No use in this period with these filters.'}
    </p>
  {:else}
    <div
      in:fade
      class={[
        'grid gap-4 transition-opacity duration-(--base)',
        usage.loading && !usage.reading?.reading && 'opacity-40'
      ]}
      aria-busy={usage.loading}
    >
      <section class="rounded-xl border bg-card px-6 pt-5 pb-4" aria-label="Total">
        <div class="flex flex-wrap items-end gap-x-10 gap-y-5">
          <div class="mr-auto">
            <h2 class="text-sm text-muted-foreground">{period}</h2>
            <p
              class="mt-1 text-5xl font-semibold tracking-tighter tabular"
              title={plain(total.tokens) + ' tokens'}
            >
              {amount(total[metric], metric)}
            </p>
            <p class="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground tabular">
              <span>{count(total.threads, 'session')}</span>
              <span>{count(total.turns, 'request')}</span>
              {#if change !== null}<span
                  title="{amount(report.previous[metric], metric)} in the period before"
                  >{change > 0 ? '+' : ''}{plain(change)}% on the period before</span
                >{/if}
              {#if metric === 'cost'}
                <Tip side="bottom">
                  {#snippet content()}
                    <div class="max-w-64 text-pretty">
                      What this use would cost at API prices, not what a subscription charges. Prices of {report.pricesDate}.
                      {#if unpriced}{percent(unpriced)} of the tokens have no known price and are not counted.{/if}
                    </div>
                  {/snippet}
                  {#snippet children({ props })}<button
                      {...props}
                      class="flex items-center gap-1 rounded-sm"
                      >API estimate<Info class="size-3" /></button
                    >{/snippet}
                </Tip>
              {/if}
            </p>
          </div>
          <ul class="-mx-3 flex flex-wrap" aria-label="Providers">
            {#each providers as row (row.provider)}
              <li
                animate:flip
                in:fade
                class={[
                  'rounded-md px-3 py-2 transition-[background-color,opacity]',
                  focus === row.provider && 'bg-accent',
                  focus !== null && focus !== row.provider && 'opacity-50'
                ]}
                onpointerenter={() => (focus = row.provider)}
                onpointerleave={() => (focus = null)}
              >
                <p class="flex items-center gap-2 text-xs text-muted-foreground">
                  <img
                    src={providerMarks[row.provider]}
                    alt=""
                    class="size-3.5 object-contain"
                  />{providerNames[row.provider]}
                </p>
                <p class="mt-1 text-lg font-semibold tracking-tight tabular">
                  {amount(row[metric], metric)}
                </p>
                <p class="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground tabular">
                  <span class="size-1.5" style:background={colorOf(row.provider)}></span>{percent(
                    share(row[metric])
                  )}
                  <span class="text-faint"
                    >{metric === 'cost' ? tokens(row.tokens) : usd(row.cost)}</span
                  >
                </p>
              </li>
            {/each}
          </ul>
        </div>
        <div class="mt-6"><UsageChart {data} {metric} {focus} /></div>
      </section>

      <section class="grid gap-8 rounded-xl border bg-card px-6 py-5" aria-label="What it is made of">
        <ShareBar
          title="What it is made of"
          note={total.cacheSavings > 0.005
            ? `${percent(cached)} of input came from the cache, which saved ${usd(total.cacheSavings)}`
            : undefined}
          segments={metric === 'tokens' ? tokenSegments(total) : costSegments(total)}
          {metric}
        />
        {#if metric === 'cost' && total.speeds.fast + total.speeds.ultrafast > 0}
          <ShareBar title="Speed" note={premium} segments={speedSegments(total)} {metric} />
        {/if}
      </section>

      <section class="overflow-hidden rounded-xl border bg-card" aria-label="Breakdown">
        <header class="flex h-14 items-center gap-3 border-b px-6">
          <h2 class="text-sm font-medium">Breakdown</h2>
          <div class="ml-auto">
            <Segments
              label="Group by"
              value={group}
              choose={(value) => (chosen = value)}
              options={groups}
            />
          </div>
        </header>
        {#key group}
          <div class="arrive overflow-x-auto">
            {#if group === 'time'}
              <table class="w-full text-sm tabular">
                <thead>
                  <tr
                    class="border-b text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2.5 [&>th]:font-normal"
                  >
                    <th class="pl-6! text-left">{hourly ? 'Hour' : 'Day'}</th>
                    {#each providers as { provider } (provider)}<th class="text-right"
                        >{providerNames[provider]}</th
                      >{/each}
                    <th class="text-right">{metric === 'cost' ? 'Total' : 'Tokens'}</th>
                    <th class="pr-6! text-right">{metric === 'cost' ? 'Tokens' : 'Cost'}</th>
                  </tr>
                </thead>
                <tbody>
                  {#each whole ? slots : slots.slice(0, all) as slot (slot.at ?? slot.date)}
                    <tr class="border-b last:border-0 [&>td]:px-3 [&>td]:py-2.5">
                      <td class="pl-6! whitespace-nowrap">{slotLabel(slot)}</td>
                      {#each providers as { provider } (provider)}<td
                          class={[
                            'text-right',
                            slot.by[provider]?.[metric] ? 'text-secondary-foreground' : 'text-faint'
                          ]}
                          >{slot.by[provider]?.[metric]
                            ? amount(slot.by[provider][metric], metric)
                            : '–'}</td
                        >{/each}
                      <td class="text-right font-medium">{amount(slot[metric], metric)}</td>
                      <td class="pr-6! text-right text-muted-foreground"
                        >{metric === 'cost' ? tokens(slot.tokens) : usd(slot.cost)}</td
                      >
                    </tr>
                  {/each}
                </tbody>
              </table>
            {:else}
              <table class="w-full table-fixed text-sm tabular">
                <thead>
                  <tr
                    class="border-b text-xs text-muted-foreground [&>th]:px-3 [&>th]:py-2.5 [&>th]:font-normal"
                  >
                    <th class="w-12 pl-6! text-left">#</th>
                    <th class="text-left">{groups.find((g) => g.value === group)?.label}</th>
                    <th class="w-28 text-right">Cost</th>
                    <th class="w-[28%] text-left max-[1000px]:w-[22%]">Share</th>
                    <th class="w-24 pr-6! text-right">Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {#each whole ? lines : lines.slice(0, all) as line, i (line.key)}
                    <tr
                      class={[
                        'border-b transition-colors last:border-0 [&>td]:px-3 [&>td]:py-2.5',
                        line.open && 'cursor-pointer hover:bg-accent'
                      ]}
                      onclick={line.open}
                    >
                      <td class="pl-6! text-faint">{i + 1}</td>
                      <td>
                        <span class="flex min-w-0 items-center gap-2.5" title={line.title}>
                          {#if line.mark}<img
                              src={line.mark}
                              alt={line.title}
                              class="size-4 object-contain"
                            />{/if}
                          {#if line.open}
                            <button
                              class="truncate rounded-sm text-left"
                              onclick={(event) => {
                                event.stopPropagation()
                                line.open?.()
                              }}>{line.label}</button
                            >
                          {:else}<span class="truncate">{line.label}</span>{/if}
                        </span>
                      </td>
                      <td class="text-right"
                        >{#if line.priced}{usd(line.cost)}{:else}<span class="text-faint">Unpriced</span
                          >{/if}</td
                      >
                      <td>
                        <span class="flex items-center gap-3">
                          <span class="min-w-0 grow"
                            ><PixelBar
                              rows={2}
                              step={6}
                              parts={[{ value: line[metric] / top, color: line.color }]}
                            /></span
                          >
                          <span class="w-11 text-right text-xs text-muted-foreground"
                            >{line[metric] ? percent(share(line[metric])) : '–'}</span
                          >
                        </span>
                      </td>
                      <td class="pr-6! text-right text-muted-foreground">{tokens(line.tokens)}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/if}
            {#if rows > all}
              <div class="border-t p-2 text-center">
                <Button variant="ghost" size="sm" onclick={() => (whole = !whole)}
                  >{whole ? 'Show fewer' : `Show all ${plain(rows)}`}</Button
                >
              </div>
            {/if}
          </div>
        {/key}
      </section>
    </div>
  {/if}
</div>
