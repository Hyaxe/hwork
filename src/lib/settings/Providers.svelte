<script lang="ts">
  import { onMount } from 'svelte'
  import Refresh from '@lucide/svelte/icons/refresh-cw'
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import { Button, Skeleton, Spinner, Switch } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { modelName, providerMarks, providerNames } from '$lib/app/format'
  import type { Provider, ProviderUpdate } from '$lib/app/types'
  import Command from './Command.svelte'
  import Confirm from './Confirm.svelte'
  import Row from './Row.svelte'
  import Configurations from './Configurations.svelte'
  import type { Group } from './Configurations.svelte'

  type Catalog = { revision: number; groups: Group[]; selected?: string }
  type Item = Provider & {
    install?: string
    login?: string
    unsupported?: string
    launchModes?: string[]
  }
  let data = $state.raw<Catalog>()
  let open = $state<number | null>(null)
  let allModels = $state(false)
  let busy = $state(false)
  let stopping = $state<number | null>(null)
  const rows = $derived(app.providers as Item[])
  /** Installed ones first, then the ones that can be installed, then the ones hwork cannot run. */
  const rank = (row: Item) => (row.installed ? 0 : row.unsupported ? 2 : 1)
  const ordered = $derived([...rows].sort((a, b) => rank(a) - rank(b) || a.index - b.index))
  const hidden = $derived(ordered.filter((row) => !row.installed).length)
  let more = $state(false)
  const shown = $derived(
    more || hidden === rows.length ? ordered : ordered.filter((row) => row.installed)
  )

  onMount(async () => {
    try {
      data = await call<Catalog>('workspace', 'profiles', { op: 'list' })
    } catch (error) {
      app.error(error)
    }
    if (!app.providers.length) await app.loadProviders()
  })

  /** Every change goes through here, because the runtime rejects a stale revision. */
  async function act(provider: number, op: string, payload: Record<string, unknown> = {}) {
    const next = await call<Catalog>('workspace', 'profiles', {
      provider,
      op,
      revision: data!.revision,
      ...payload
    })
    data = next
    await app.loadProviders(true)
  }
  async function toggle(provider: number, value: boolean) {
    stopping = null
    try {
      await act(provider, 'enable', { value })
    } catch (error) {
      app.error(error)
    }
  }
  /** Also looks for tools that were installed since the last check. */
  async function check() {
    if (busy || !data) return
    busy = true
    try {
      data = await call<Catalog>('workspace', 'profiles', { op: 'list' })
      for (const [provider, group] of data.groups.entries()) {
        const entry = group.entries.find((e) => e.id === group.active)
        if (
          !group.enabled ||
          !entry ||
          entry.available ||
          rows[provider]?.unsupported ||
          (rows[provider]?.launchModes && !entry.launchMode)
        )
          continue
        const found: { token: string } | null = await call('workspace', 'profiles', {
          op: 'detect',
          provider,
          revision: data.revision
        }).catch(() => null)
        if (found)
          data = await call<Catalog>('workspace', 'profiles', {
            op: 'save',
            provider,
            revision: data.revision,
            id: entry.id,
            from: entry.id,
            name: entry.name,
            model: entry.model,
            launchMode: entry.launchMode,
            token: found.token
          })
      }
      await app.loadProviders(true)
      await app.checkUpdates(true)
    } catch (error) {
      app.error(error)
    } finally {
      busy = false
    }
  }
  const updateOf = (index: number) => app.updates.rows.find((row) => row.provider === index)
  const ready = $derived(app.outdated.filter((row) => row.canUpdate && !row.state?.active))
  function progress({ latest, state }: ProviderUpdate) {
    if (state?.phase === 'installing') return 'Updating to ' + latest
    if (state?.phase === 'waiting')
      return 'Waiting for ' + state.replies + (state.replies === 1 ? ' reply' : ' replies')
    return 'Waiting to update'
  }
  async function automatic(value: boolean) {
    try {
      app.updates = await call('providers', 'updates', { op: 'automatic', value })
    } catch (error) {
      app.error(error)
    }
  }
  function describe(row: Item, group: Group) {
    if (row.unsupported) return { text: 'Not supported yet', dot: 'bg-faint' }
    if (!group.enabled) return { text: 'Off', dot: 'bg-faint' }
    if (!row.installed) return { text: 'Not installed', dot: 'bg-faint' }
    if (row.auth === 'signin') return { text: 'Sign in needed', dot: 'bg-waiting' }
    if (!row.version) return { text: 'Not responding', dot: 'bg-destructive' }
    if (row.auth === 'ready') return { text: 'Signed in', dot: 'bg-positive' }
    return {
      text: 'Installed',
      dot: 'bg-positive',
      title: 'Sign-in is checked when a thread starts.'
    }
  }
</script>

<div class="flex items-center justify-between border-b pb-2">
  <p class="text-xs text-muted-foreground">
    hwork uses the sign-in of each tool and never sees your password.
  </p>
  <div class="flex shrink-0 items-center gap-1">
    {#if ready.length > 1}<span transition:fade
        ><Button variant="secondary" size="sm" onclick={() => app.updateProviders()}
          >Update all {ready.length}</Button
        ></span
      >{/if}
    <Button variant="ghost" size="sm" disabled={busy || !data} onclick={check}
      ><Refresh class={busy ? 'animate-spin' : ''} />Check again</Button
    >
  </div>
</div>

{#if data && rows.length}
  <div in:fade class="divide-y">
    {#each shown as row (row.index)}
      {@const index = row.index}
      {@const group = data.groups[index]}
      {@const status = describe(row, group)}
      {@const expanded = open === index}
      {@const update = group.enabled ? updateOf(index) : undefined}
      {@const hint = (row.installed ? row.login : row.install) ?? row.command ?? ''}
      <section animate:flip transition:slide id="provider-{index}" aria-label={row.name}>
        <div class="flex h-14 items-center gap-3">
          <button
            class="group flex h-full min-w-0 grow items-center gap-3 text-left"
            aria-expanded={expanded}
            onclick={() => ((open = expanded ? null : index), (allModels = false))}
          >
            <Chevron
              class={[
                'size-4 text-faint transition-transform duration-120 group-hover:text-foreground',
                expanded && 'rotate-90'
              ]}
            />
            <img
              src={providerMarks[index]}
              alt=""
              class={['size-5 object-contain', !group.enabled && 'opacity-40']}
            />
            <span class="text-base font-medium">{row.name}</span>
            {#if row.version && group.enabled}<span transition:fade class="font-mono text-xs text-faint"
                >{update?.current ?? row.version}</span
              >{/if}
          </button>
          {#if update?.state?.active}
            <span in:fade class="flex items-center gap-2 text-xs text-muted-foreground" role="status"
              ><Spinner />{progress(update)}</span
            >
            {#if update.state.phase !== 'installing'}<Button
                variant="ghost"
                size="xs"
                aria-label="Cancel the update of {row.name}"
                onclick={() => app.updateProvider(index, 'cancel')}>Cancel</Button
              >{/if}
          {:else if update?.behind && update.canUpdate}
            <span in:fade
              ><Button
                variant="secondary"
                size="xs"
                aria-label="Update {row.name} to {update.latest}"
                title={update.command}
                onclick={() => app.updateProvider(index)}
                >{update.state?.phase === 'failed' ? 'Try again' : 'Update to ' + update.latest}</Button
              ></span
            >
          {:else if update?.behind}
            <button
              in:fade
              class="text-xs text-muted-foreground hover:text-foreground"
              onclick={() => ((open = index), (allModels = false))}>{update.latest} available</button
            >
          {/if}
          <span
            class="flex items-center gap-2 text-xs text-muted-foreground"
            title={'title' in status ? status.title : undefined}
            ><span class={['size-1.5 rounded-full', status.dot]}></span>{status.text}</span
          >
          {#if row.installed || !group.enabled}<Switch
              aria-label="Use {row.name}"
              bind:checked={
                () => group.enabled, (on) => (on ? void toggle(index, true) : (stopping = index))
              }
            />{/if}
        </div>
        {#if update?.state?.phase === 'failed'}
          <p transition:slide class="mb-4 ml-7 text-sm text-pretty text-destructive" role="alert">
            {update.state.error}
          </p>
        {/if}
        {#if expanded && update?.behind && (!update.canUpdate || update.state?.phase === 'failed')}
          <div transition:slide class="mb-4 ml-7">
            <p class="mb-2 text-sm text-secondary-foreground">
              {update.command
                ? 'Run this in a terminal to update, then select Check again.'
                : 'Update it with the tool that installed it, then select Check again.'}
            </p>
            {#if update.command}<Command command={update.command} />{/if}
          </div>
        {/if}
        {#if expanded && row.unsupported}
          <p in:fade class="mb-4 ml-7 text-sm text-muted-foreground">{row.unsupported}</p>
        {:else if expanded && group.enabled && (!row.installed || row.auth === 'signin' || (row.auth === 'unknown' && row.login))}
          <div in:fade class="mb-4 ml-7">
            <p class="mb-2 text-sm text-secondary-foreground">
              {row.installed
                ? row.auth === 'signin'
                  ? 'Run this in a terminal to sign in, then select Check again.'
                  : 'Not signed in yet? Run this in a terminal.'
                : 'Install the CLI, then select Check again.'}
            </p>
            {#if /^(Install|Sign in|Run )/.test(hint)}
              <p class="text-sm text-muted-foreground">{hint}</p>
            {:else}<Command command={hint} />{/if}
            {#if !row.installed}<p transition:slide class="mt-2 text-xs text-muted-foreground">
                Installed somewhere else? <button
                  class="text-foreground underline underline-offset-4"
                  onclick={() => (open = index)}>Choose the executable</button
                > in its configuration.
              </p>{/if}
          </div>
        {:else if expanded && group.enabled && !row.version}
          <p in:fade class="mb-4 ml-7 text-sm text-destructive">
            {row.error || 'The executable did not report a version.'}
          </p>
        {/if}
        {#if expanded && !row.unsupported}
          <div transition:slide class="mb-6 ml-7 flex flex-col gap-5">
            <Configurations
              provider={index}
              launchModes={row.launchModes}
              {group}
              act={(op, payload) => act(index, op, payload)}
              revision={data.revision}
            />
            {#if row.models.length}
              {@const list = allModels ? row.models : row.models.slice(0, 8)}
              <div transition:fade>
                <h3 class="mb-1.5 text-xs font-medium text-muted-foreground">Models</h3>
                <ul class="grid grid-cols-2 gap-x-6">
                  {#each list as model (model.id)}
                    <li animate:flip transition:slide class="flex h-7 min-w-0 items-baseline gap-2">
                      <span class="shrink-0 text-sm">{modelName(model.label)}</span>
                      {#if model.id === row.default}<span
                          transition:fade
                          class="shrink-0 text-xs text-muted-foreground">default</span
                        >{/if}
                      <span class="min-w-0 truncate font-mono text-2xs text-faint" title={model.id}
                        >{model.id}</span
                      >
                    </li>
                  {/each}
                </ul>
                {#if row.models.length > 8}<Button
                    variant="ghost"
                    size="xs"
                    class="-ml-2 mt-1"
                    onclick={() => (allModels = !allModels)}
                    >{allModels ? 'Show fewer' : 'Show all ' + row.models.length}</Button
                  >{/if}
              </div>
            {/if}
          </div>
        {/if}
      </section>
    {/each}
  </div>
  {#if hidden && hidden < rows.length}
    <button
      id="more-providers"
      class="flex h-12 w-full items-center gap-3 border-t text-sm text-muted-foreground hover:text-foreground"
      aria-expanded={more}
      onclick={() => (more = !more)}
    >
      <Chevron class={['size-4 text-faint transition-transform', more && '-rotate-90']} />
      {more ? 'Show only installed' : `Add another provider (${hidden})`}
    </button>
  {/if}
  <div class="mt-6 border-t">
    <Row
      id="provider-updates"
      label="Check for updates"
      hint="Asks npm and the download page of each tool once an hour while hwork is open. Nothing is installed until you select Update."
    >
      <Switch
        aria-label="Check for updates"
        bind:checked={() => app.updates.enabled, (on) => void automatic(on)}
      />
    </Row>
  </div>
{:else}
  {#each providerNames as row (row)}<div class="flex h-14 items-center gap-3 border-b">
      <Skeleton class="size-5" /><Skeleton class="h-4 w-28" /><Skeleton class="ml-auto h-4 w-20" />
    </div>{/each}
{/if}

{#if stopping !== null}
  {@const index = stopping}
  <Confirm
    title="Turn off {providerNames[index]}?"
    text="Its open sessions end and its scheduled tasks pause. Your threads stay."
    action="Turn off"
    run={() => toggle(index, false)}
    close={() => (stopping = null)}
  />
{/if}
