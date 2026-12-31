<script lang="ts">
  import External from '@lucide/svelte/icons/external-link'
  import Ticket from '@lucide/svelte/icons/ticket'
  import { Badge, Button, Skeleton, Tip } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { providerMarks, providerNames, until } from '$lib/app/format'
  import type { Limit } from '$lib/app/types'
  import Confirm from './Confirm.svelte'
  import PixelBar from './PixelBar.svelte'
  import { colorOf, count, evenPace, forecast, left } from './usage'
  import { usage } from './usageView.svelte'

  let { probing }: { probing: boolean } = $props()

  const pages: Record<number, string> = {
    0: 'https://chatgpt.com/codex/settings/usage',
    1: 'https://claude.ai/settings/usage'
  }
  const names: Record<string, string> = { '5h': 'Session', Week: 'Weekly', Month: 'Monthly' }
  const name = (label: string) => names[label] ?? label.replace(/^(.+) week$/, 'Weekly · $1')

  const cards = $derived(
    providerNames
      .map((title, index) => ({
        title,
        index,
        status: app.limitStatus[index] ?? 'off',
        account: app.accounts[index],
        rows: app.limits
          .filter((row) => (row.provider ?? 0) === index)
          .toSorted((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity))
      }))
      .filter(({ index, status, rows }) =>
        usage.choices.hidden.includes(index) ? false : rows.length || status === 'checking'
      )
  )
  const silent = $derived(
    app.limitStatus.flatMap((status, index) =>
      status === 'unavailable' &&
      !usage.choices.hidden.includes(index) &&
      !cards.some((card) => card.index === index)
        ? [providerNames[index]]
        : []
    )
  )
  const resetAt = (time: number) =>
    new Date(time).toLocaleString(
      'en-GB',
      time - app.now < 72000000
        ? { hour: '2-digit', minute: '2-digit' }
        : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
    )

  /** The one thing to know: what runs out first, or that nothing does. */
  const verdict = $derived.by(() => {
    const all = cards.flatMap(({ title, rows }) =>
      rows.map((row) => ({ row, title, next: forecast(row, app.now) }))
    )
    if (!all.length) return null
    const what = ({ title, row }: (typeof all)[number]) => title + ' ' + name(row.label).toLowerCase()
    const spent = all.find(({ row }) => left(row) === 0)
    if (spent)
      return {
        text: what(spent) + ' is used up',
        note: spent.row.reset ? 'It comes back in ' + until(spent.row.reset, app.now) + '.' : ''
      }
    const out = all
      .flatMap((item) => (item.next && 'out' in item.next ? [{ ...item, out: item.next.out }] : []))
      .toSorted((a, b) => a.out - b.out)[0]
    if (out)
      return {
        text: what(out) + ' runs out in ' + until(app.now + out.out, app.now),
        note: `At the present rate, ${until(out.row.reset! - out.out, app.now)} before it resets.`
      }
    const low = all.toSorted((a, b) => left(a.row) - left(b.row))[0]
    return {
      text: 'Nothing runs out before its reset',
      note: `${what(low)} is the lowest, with ${left(low.row)}% left.`
    }
  })

  let asking = $state(false)
  let spending = $state(false)
  let outcome = $state('')
  const outcomes: Record<string, string> = {
    reset: 'Reset used. Your limits are clear again.',
    nothingToReset: 'Nothing to reset right now. The reset was not used.',
    noCredit: 'No saved reset is left.',
    alreadyRedeemed: 'That reset was already used.'
  }
  async function spend() {
    spending = true
    outcome = ''
    try {
      outcome = outcomes[await call<string>('workspace', 'usage', { op: 'reset', provider: 0 })]
      await app.refresh()
    } catch (error) {
      outcome = (error as Error).message
    } finally {
      spending = false
    }
  }
</script>

{#snippet gauge(row: Limit, color: string, provider: string)}
  {@const rest = left(row)}
  {@const even = evenPace(row, app.now)}
  {@const next = forecast(row, app.now)}
  <div class="min-w-0">
    <p class="flex items-baseline gap-2 text-sm">
      <span class="truncate text-secondary-foreground" title={row.label}>{name(row.label)}</span>
      {#if row.reset}<span class="ml-auto shrink-0 text-xs text-muted-foreground tabular"
          >resets in {until(row.reset, app.now)}</span
        >{/if}
    </p>
    <Tip side="top">
      {#snippet content()}
        <dl
          class="grid grid-cols-[auto_auto] gap-x-5 gap-y-1 tabular [&>dd]:text-right [&>dt]:text-muted-foreground"
        >
          <dt>Left</dt>
          <dd>{rest}%</dd>
          {#if row.reset}
            <dt>Resets</dt>
            <dd>{resetAt(row.reset)}</dd>
          {/if}
          {#if even !== null}
            <dt>White line</dt>
            <dd>{even}%, if used evenly</dd>
          {/if}
        </dl>
      {/snippet}
      {#snippet children({ props })}
        <div
          {...props}
          role="meter"
          tabindex="0"
          aria-label="{provider} {name(row.label)}, {rest}% left"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={rest}
          class="mt-2.5 cursor-default rounded-sm"
        >
          <PixelBar
            parts={[{ value: rest / 100, color }]}
            mark={even === null ? null : even / 100}
            rows={8}
          />
        </div>
      {/snippet}
    </Tip>
    <p class="mt-2.5 flex items-baseline gap-2 tabular">
      <span
        class={[
          'text-2xl font-semibold tracking-tight transition-colors',
          rest <= 20 && 'text-waiting'
        ]}>{rest}%</span
      >
      <span class="text-sm text-muted-foreground">left</span>
      {#if next}
        <span class={['ml-auto text-xs', 'out' in next ? 'text-waiting' : 'text-muted-foreground']}
          >{'out' in next
            ? 'gone in ' + until(app.now + next.out, app.now) + ' at this rate'
            : 'about ' + next.spare + '% to spare'}</span
        >
      {/if}
    </p>
  </div>
{/snippet}

<div id="limits" class="grid gap-4">
  {#if verdict}
    <div in:fade class="pt-1 pb-3">
      <h2 class="text-xl font-semibold tracking-tight text-balance tabular">{verdict.text}</h2>
      {#if verdict.note}<p class="mt-1 text-sm text-muted-foreground tabular">{verdict.note}</p>{/if}
    </div>
  {/if}
  {#each cards as card (card.index)}
    <section
      transition:slide
      class="overflow-hidden rounded-xl border bg-card"
      aria-label="{card.title} limits"
    >
      <header class="flex h-14 items-center gap-2.5 px-6">
        <img src={providerMarks[card.index]} alt="" class="size-4 object-contain" />
        <h2 class="text-sm font-medium">{card.title}</h2>
        {#if card.account?.plan}<Badge variant="secondary">{card.account.plan}</Badge>{/if}
        {#if card.status === 'unavailable'}<span transition:fade class="text-xs text-waiting"
            >Could not be read again. These are the last known values.</span
          >{/if}
        {#if pages[card.index]}
          <a
            href={pages[card.index]}
            target="_blank"
            rel="noreferrer"
            class="ml-auto flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >Manage usage<External class="size-3.5" /></a
          >
        {/if}
      </header>
      <div
        class={[
          'grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-x-10 gap-y-7 px-6 pb-6 transition-opacity',
          probing && 'opacity-60'
        ]}
      >
        {#each card.rows as row (row.label)}
          {@render gauge(row, colorOf(card.index), card.title)}
        {:else}
          <div class="grid gap-3" role="status" aria-label="Reading limits">
            <Skeleton class="h-14 w-full" />
          </div>
        {/each}
      </div>
      {#if card.account?.resets || (card.index === 0 && outcome)}
        <footer transition:slide class="flex min-h-12 items-center gap-2.5 border-t px-5 py-2 text-sm">
          <Ticket class="size-4 text-muted-foreground" />
          {#if outcome}<span in:fade role="status">{outcome}</span>{/if}
          {#if card.account?.resets}
            <span class="text-muted-foreground"
              >{count(card.account.resets, 'saved reset')}{#if card.account.expires}, the first ends in {until(
                  card.account.expires,
                  app.now
                )}{/if}</span
            >
            <Button
              variant="outline"
              size="sm"
              class="ml-auto"
              disabled={spending}
              onclick={() => (asking = true)}>{spending ? 'Using it' : 'Use a reset'}</Button
            >
          {/if}
        </footer>
      {/if}
    </section>
  {/each}

  {#if !cards.length}
    <p
      in:fade
      class="rounded-xl border border-dashed px-5 py-10 text-center text-sm text-muted-foreground"
    >
      No limits to show. Codex and Claude report them when they are signed in with a subscription.
    </p>
  {/if}
  {#if silent.length}
    <p transition:slide class="text-sm text-muted-foreground">
      {silent.join(' and ')} reported no limits. Check that the CLI is signed in with a subscription.
    </p>
  {/if}
</div>

{#if asking}
  <Confirm
    title="Use a saved reset?"
    text="It clears your Codex limits now and is gone afterwards."
    action="Use reset"
    run={spend}
    close={() => (asking = false)}
  />
{/if}
