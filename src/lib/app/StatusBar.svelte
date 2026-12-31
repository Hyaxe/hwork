<script lang="ts">
  import Settings from '@lucide/svelte/icons/settings'
  import Clock from '@lucide/svelte/icons/calendar-clock'
  import Learn from '@lucide/svelte/icons/graduation-cap'
  import Chart from '@lucide/svelte/icons/chart-no-axes-column'
  import Update from '@lucide/svelte/icons/circle-arrow-up'
  import Restart from '@lucide/svelte/icons/rotate-cw'
  import { Popover, Skeleton, Spinner, Tip } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { left } from '$lib/settings/usage'
  import { app, connection } from './app.svelte'
  import { compact, providerMarks, providerNames, until } from './format'

  const providerOf = (limit: { provider?: number }) => limit.provider ?? 0
  const short = (label: string) =>
    label
      .replace(/codex|claude|opencode/gi, '')
      .replace(/[·:]/g, '')
      .trim() || 'limit'
  /** Only providers that are installed and on. One without limits shows its tokens once it has some. */
  const rows = $derived(
    providerNames
      .map((name, index) => ({
        name,
        index,
        status: app.limitStatus[index] ?? 'off',
        limits: app.limits.filter((l) => providerOf(l) === index),
        tokens: app.usage.find((u) => u.provider === index)?.tokens ?? 0
      }))
      .filter((p) => p.status !== 'off' && (p.status !== 'none' || p.limits.length || p.tokens))
  )
  const working = $derived(app.rows.filter((r) => r.status === 'working' || r.status === 'waiting'))
</script>

<footer
  class="z-10 flex min-w-0 items-center gap-1 px-2 text-xs text-muted-foreground tabular select-none"
>
  <Tip text="Settings" keys={preferences.keys('settings')} side="top">
    {#snippet children({ props })}
      <button
        {...props}
        aria-label="Settings"
        class="grid size-6 place-items-center rounded-sm hover:bg-accent hover:text-foreground"
        onclick={() => (app.settingsPage = 'general')}><Settings class="size-3.5" /></button
      >
    {/snippet}
  </Tip>
  {#if app.release && ['ready', 'waiting', 'installing'].includes(app.release.phase)}
    {@const { phase, latest } = app.release}
    <button
      transition:fade
      class="flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1.5 text-foreground hover:bg-accent"
      title={phase === 'ready'
        ? 'Install hwork ' + latest + ' and open it again'
        : 'hwork ' + latest + ' installs when the replies in progress end'}
      onclick={() => (phase === 'ready' ? app.installRelease() : (app.settingsPage = 'general'))}
      >{#if phase === 'ready'}<Restart class="size-3.5" />Restart to update{:else}<Spinner />{phase ===
        'waiting'
          ? 'Update waiting'
          : 'Restarting'}{/if}</button
    >
  {/if}
  {#if app.outdated.length}
    {@const names = app.outdated.map((row) => providerNames[row.provider]).join(', ')}
    <button
      transition:fade
      class="flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1.5 hover:bg-accent hover:text-foreground"
      title="New version of {names}"
      onclick={() => (app.settingsPage = 'providers')}
      >{#if app.outdated.some((row) => row.state?.active)}<Spinner />Updating{:else}<Update
          class="size-3.5"
        />{app.outdated.length === 1 ? 'Update' : app.outdated.length + ' updates'}{/if}</button
    >
  {/if}
  <Tip text="Scheduled tasks and archive" side="top">
    {#snippet children({ props })}
      <button
        {...props}
        aria-label="Scheduled tasks and archive"
        class="grid size-6 place-items-center rounded-sm hover:bg-accent hover:text-foreground"
        onclick={() => (app.settingsPage = 'data')}><Clock class="size-3.5" /></button
      >
    {/snippet}
  </Tip>
  {#if app.review}
    <button
      transition:fade
      class="flex h-6 shrink-0 items-center gap-1.5 rounded-sm px-1.5 hover:bg-accent hover:text-foreground"
      title="Go over what you missed or skipped in Learn mode"
      onclick={() => (app.reviewing = true)}><Learn class="size-3.5" />{app.review} to review</button
    >
  {/if}
  <span class="mx-1.5 h-3.5 w-px bg-border"></span>
  <button
    aria-label="Usage"
    class="flex h-6 items-center gap-1.5 rounded-sm px-1.5 hover:bg-accent hover:text-foreground"
    onclick={() => (app.settingsPage = 'usage')}><Chart class="size-3.5" />Usage</button
  >
  {#each rows as row (row.index)}
    <button
      class="flex h-6 min-w-0 items-center gap-2 rounded-sm px-2 hover:bg-accent hover:text-foreground"
      title="{row.name} usage"
      onclick={() => (app.settingsPage = 'usage')}
    >
      <img src={providerMarks[row.index]} alt={row.name} class="size-3.5 object-contain" />
      {#each row.limits as limit (limit.label)}
        <span
          class="flex items-center gap-1.5"
          title={left(limit) +
            '% left' +
            (limit.reset ? ', resets in ' + until(limit.reset, app.now) : '')}
        >
          <span class="text-faint">{short(limit.label)}</span>
          <span class="h-[3px] w-10 overflow-hidden rounded-full bg-input max-[1100px]:hidden"
            ><span
              class={[
                'block h-full rounded-full transition-[width] duration-(--panel)',
                left(limit) <= 20 ? 'bg-waiting' : 'bg-muted-foreground'
              ]}
              style:width="{left(limit)}%"
            ></span></span
          >
          <span class={left(limit) <= 20 ? 'text-waiting' : 'text-secondary-foreground'}
            >{left(limit)}%</span
          >
        </span>
      {:else}
        {#if row.status === 'checking'}
          {#each ['5h', 'Week'] as name (name)}
            <span class="flex items-center gap-1.5" title="Reading limits"
              ><span class="text-faint">{name}</span><Skeleton
                class="h-[3px] w-10 rounded-full"
              /></span
            >
          {/each}
        {:else if row.tokens}<span class="text-secondary-foreground">{compact(row.tokens)}</span><span
            class="-ml-1 text-faint">tokens</span
          >
        {:else}<span class="text-faint">No limits reported</span>{/if}
      {/each}
    </button>
  {/each}
  <div class="ml-auto flex items-center gap-1">
    {#if working.length}
      <Popover.Root>
        <Popover.Trigger
          class="flex h-6 items-center gap-1.5 rounded-sm px-2 hover:bg-accent hover:text-foreground"
        >
          {#if app.waitingCount}<span transition:fade class="size-1.5 rounded-full bg-waiting"
            ></span><span transition:fade class="text-waiting">{app.waitingCount} needs you</span>{/if}
          {#if app.workingCount}<Spinner class="size-3" />{app.workingCount} working{/if}
        </Popover.Trigger>
        <Popover.Content align="end" side="top" class="w-80">
          {#each working as row (row.id)}
            <Popover.Close
              class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent"
              onclick={() => app.open(row.id)}
              >{#if row.status === 'waiting'}<span in:fade class="mx-1 size-1.5 rounded-full bg-waiting"
                ></span>{:else}<Spinner />{/if}<span class="truncate">{row.title}</span></Popover.Close
            >
          {/each}
        </Popover.Content>
      </Popover.Root>
    {/if}
    {#if connection.state !== 'open'}
      <span transition:fade class="flex items-center gap-1.5 px-1.5 text-faint"
        ><span class="size-1.5 rounded-full bg-waiting"></span>Reconnecting</span
      >
    {/if}
  </div>
</footer>
