<script lang="ts">
  import { call } from '$lib/api'
  import { Button, Dialog, Skeleton } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { providerMarks, providerNames } from '$lib/app/format'
  import ShareBar from './ShareBar.svelte'
  import UsageChart from './UsageChart.svelte'
  import {
    colorOf,
    costSegments,
    percent,
    points,
    speedSegments,
    tokens,
    tokenSegments,
    usd,
    type Metric,
    type Report
  } from './usage'
  import { periods, usage } from './usageView.svelte'

  let { provider, model, close }: { provider: number; model: string; close: () => void } = $props()
  const metric = $derived<Metric>(usage.choices.view === 'cost' ? 'cost' : 'tokens')
  let report = $state.raw<Report>()
  let error = $state('')
  $effect(() => {
    // Runs again with every new report, which is also what follows a changed price.
    const whole = usage.report
    let gone = false
    call<Report>('workspace', 'analytics', { ...usage.filter(), provider, model }).then(
      (value) => !gone && whole && (report = value),
      (problem) => !gone && (error = (problem as Error).message)
    )
    return () => (gone = true)
  })
  const total = $derived(report?.total)
  const all = $derived(usage.report?.total[metric] ?? 0)
  const part = $derived(all && total ? percent(total[metric] / all) : '0%')
  const input = $derived(total ? total.input + total.cacheRead + total.cacheWrite : 0)
  const pricedTokens = $derived(total ? total.tokens - total.unpricedTokens : 0)
  const facts = $derived(
    total
      ? [
          ['Cost', total.priced ? usd(total.cost) : 'Unpriced'],
          ['Tokens', tokens(total.tokens)],
          ['Per 1M tokens', pricedTokens ? usd((total.cost / pricedTokens) * 1e6) : '–'],
          ['Cache hit', input ? percent(total.cacheRead / input) : '–']
        ]
      : []
  )
</script>

<Dialog title={model} bare {close} class="w-[min(768px,calc(100vw-32px))]">
  <header class="flex items-center gap-3 border-b px-6 py-4">
    <img src={providerMarks[provider]} alt="" class="size-6 object-contain" />
    <div class="min-w-0">
      <p class="truncate text-base font-semibold tracking-tight">{model}</p>
      <p class="text-xs text-muted-foreground tabular">
        {providerNames[provider]} · {part} of {metric === 'cost' ? 'cost' : 'tokens'} · {periods
          .find((p) => p.value === usage.shown.days)
          ?.name.toLowerCase()}
      </p>
    </div>
  </header>
  <div class="min-h-0 grow overflow-y-auto px-6 py-5">
    {#if error}
      <p role="alert" class="text-sm">{error}</p>
    {:else if !report || !total}
      <div class="grid gap-5" role="status" aria-label="Loading model">
        <Skeleton class="h-14" /><Skeleton class="h-56" /><Skeleton class="h-12" />
      </div>
    {:else}
      <div in:fade class="grid gap-6">
        <dl class="grid grid-cols-4 gap-4 max-[640px]:grid-cols-2">
          {#each facts as [label, value] (label)}
            <div>
              <dt class="text-xs text-muted-foreground">{label}</dt>
              <dd class="mt-1 text-xl font-semibold tracking-tight tabular">{value}</dd>
            </div>
          {/each}
        </dl>
        <UsageChart data={points(report, metric)} {metric} color={colorOf(provider)} />
        <ShareBar title="Tokens by type" segments={tokenSegments(total)} metric="tokens" />
        <ShareBar title="Cost by type" segments={costSegments(total)} metric="cost" />
        {#if total.speeds.fast + total.speeds.ultrafast > 0}
          <ShareBar title="Cost by speed" segments={speedSegments(total)} metric="cost" />
        {/if}
      </div>
    {/if}
  </div>
  <footer class="flex items-center gap-2 border-t px-6 py-3">
    {#if total?.unpricedTokens}<p in:fade class="text-xs text-muted-foreground tabular">
        {tokens(total.unpricedTokens)} tokens have no known price
      </p>{/if}
    <Button variant="outline" class="ml-auto" onclick={() => (usage.pricing = { provider, model })}
      >{total?.unpricedTokens ? 'Set price' : 'Change price'}</Button
    >
    <Button variant="secondary" onclick={close}>Close</Button>
  </footer>
</Dialog>
