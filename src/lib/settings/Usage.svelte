<script lang="ts">
  import { onMount } from 'svelte'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Refresh from '@lucide/svelte/icons/refresh-cw'
  import Tag from '@lucide/svelte/icons/tag'
  import { Button, DropdownMenu, Select, Tip } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { providerMarks, providerNames } from '$lib/app/format'
  import Prices from './Prices.svelte'
  import Segments from './Segments.svelte'
  import UsageLimits from './UsageLimits.svelte'
  import UsageModel from './UsageModel.svelte'
  import UsageOverview from './UsageOverview.svelte'
  import { periods, usage, views } from './usageView.svelte'

  const choices = $derived(usage.choices)
  const limits = $derived(choices.view === 'limits')
  let probing = $state(false)
  const busy = $derived(limits ? probing : !!usage.reading?.reading)

  const progress = $derived(
    !limits && usage.reading?.reading && usage.reading.total ? usage.reading : null
  )

  onMount(() => usage.start())
  $effect(() => {
    if (limits) return
    usage.filter()
    void usage.load()
  })
  $effect(() => {
    if (limits) return
    choices.days
    choices.scope
    void usage.refresh()
  })

  async function again() {
    if (busy) return
    if (!limits) return usage.refresh(true)
    probing = true
    try {
      await app.checkLimits(true)
    } finally {
      probing = false
    }
  }

  /** Providers with something to hide or show, in their usual order. */
  const seen = $derived(
    providerNames
      .map((name, index) => ({ name, index }))
      .filter(
        ({ index }) =>
          choices.hidden.includes(index) ||
          !['off', undefined].includes(app.limitStatus[index]) ||
          usage.report?.providers.some((row) => row.provider === index)
      )
  )
  const off = $derived(seen.filter(({ index }) => choices.hidden.includes(index)))
  const providerLabel = $derived.by(() => {
    if (!off.length) return 'All providers'
    const on = seen.filter(({ index }) => !choices.hidden.includes(index))
    return on.length === 1 ? on[0].name : on.length + ' providers'
  })
  const toggle = (index: number, on: boolean) =>
    usage.choose({
      hidden: on ? choices.hidden.filter((i) => i !== index) : [...choices.hidden, index]
    })

  function key(event: KeyboardEvent) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.repeat) return
    if (event.defaultPrevented || event.isComposing || app.palette || app.interactions.length) return
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable]')) return
    const open = document.querySelectorAll(
      '[role=dialog],[role=alertdialog],[role=menu],[role=listbox]'
    )
    if ([...open].some((element) => !element.closest('[inert]'))) return
    const pressed = event.key.toLowerCase()
    const view = views.find((v) => v.value[0] === pressed)
    const period = periods[Number(pressed) - 1]
    if (view) usage.choose({ view: view.value })
    else if (period && !limits) usage.choose({ days: period.value })
    else if (pressed === 'r') void again()
    else return
    event.preventDefault()
  }
</script>

<svelte:window onkeydown={key} />

<div class="mb-5 flex flex-wrap items-center gap-2">
  <Segments
    label="Show"
    value={choices.view}
    choose={(view) => usage.choose({ view })}
    options={views}
  />
  {#if !limits}
    <div transition:fade>
      <Segments
        label="Period"
        value={choices.days}
        choose={(days) => usage.choose({ days })}
        options={periods}
      />
    </div>
  {/if}
  <div class="ml-auto flex flex-wrap items-center gap-2">
    {#if !limits}
      <Select
        aria-label="Project"
        class="w-36"
        bind:value={usage.folder}
        options={[
          { value: '*', label: 'All projects' },
          ...app.folders.map((value) => ({ value, label: app.projectName(value), title: value })),
          { value: '', label: 'No project' }
        ]}
      />
      <Select
        aria-label="Source"
        class="w-36"
        value={choices.scope}
        onChange={(scope) => usage.choose({ scope: scope as 'all' | 'hwork' })}
        options={[
          {
            value: 'all',
            label: 'This computer',
            title: 'Everything the CLIs did, also outside hwork'
          },
          { value: 'hwork', label: 'Only hwork', title: 'Work done in hwork threads' }
        ]}
      />
    {/if}
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}<Button {...props} variant="outline" class="gap-2 font-normal"
            >{providerLabel}<Chevron class="size-3.5 text-muted-foreground" /></Button
          >{/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-52">
        <DropdownMenu.CheckboxItem
          checked={!off.length}
          onCheckedChange={(on) => usage.choose({ hidden: on ? [] : seen.map(({ index }) => index) })}
          >All providers</DropdownMenu.CheckboxItem
        >
        <DropdownMenu.Separator />
        {#each seen as { name, index } (index)}
          <DropdownMenu.CheckboxItem
            checked={!choices.hidden.includes(index)}
            onCheckedChange={(on) => toggle(index, on)}
            ><img
              src={providerMarks[index]}
              alt=""
              class="size-4 object-contain"
            />{name}</DropdownMenu.CheckboxItem
          >
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
    {#if !limits}
      <Tip text="Model prices">
        {#snippet children({ props })}<Button
            {...props}
            variant="ghost"
            size="icon"
            aria-label="Model prices"
            onclick={() => (usage.pricing = {})}><Tag /></Button
          >{/snippet}
      </Tip>
    {/if}
    <Tip text={limits ? 'Check limits now' : 'Read again'} keys="R">
      {#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon"
          aria-label={limits ? 'Check limits now' : 'Read again'}
          aria-busy={busy}
          onclick={again}><Refresh class={busy ? 'animate-spin' : ''} /></Button
        >{/snippet}
    </Tip>
  </div>
</div>

{#if progress}
  <div transition:slide class="overflow-hidden">
    <div class="mb-5 flex items-center gap-3 text-xs text-muted-foreground tabular" role="status">
      <span class="shrink-0"
        >Reading the sessions of your CLIs, {progress.done.toLocaleString('en-US')} of {progress.total.toLocaleString(
          'en-US'
        )}</span
      >
      <span class="h-1 grow overflow-hidden rounded-full bg-accent"
        ><span
          class="block h-full rounded-full bg-muted-foreground transition-[width] duration-(--panel)"
          style:width="{(100 * progress.done) / progress.total}%"
        ></span></span
      >
    </div>
  </div>
{/if}

{#key limits}
  <div class="arrive">
    {#if limits}<UsageLimits {probing} />{:else}<UsageOverview />{/if}
  </div>
{/key}

{#if usage.model}<UsageModel {...usage.model} close={() => (usage.model = null)} />{/if}
{#if usage.pricing}<Prices
    {...usage.pricing}
    done={() => usage.load()}
    close={() => (usage.pricing = null)}
  />{/if}
