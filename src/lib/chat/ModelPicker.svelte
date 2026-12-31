<script lang="ts">
  import Search from '@lucide/svelte/icons/search'
  import Check from '@lucide/svelte/icons/check'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Settings from '@lucide/svelte/icons/settings'
  import { Popover } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { app } from '$lib/app/app.svelte'
  import { useChat } from './context'
  import { modelName, providerMarks, providerNames } from '$lib/app/format'
  import type { Model } from '$lib/app/types'

  const chat = useChat()
  let open = $state(false)
  let query = $state('')
  let index = $state(0)
  let side = $state(0)
  const settings = $derived(chat.thread!.settings)
  const provider = $derived(app.providers.find((p) => p.index === settings.provider))
  const model = $derived(provider?.models.find((m) => m.id === (settings.model || provider?.default)))
  const label = $derived(
    model || settings.model
      ? modelName(model?.label ?? settings.model)
      : providerNames[settings.provider]
  )
  const installed = $derived(app.providers.filter((p) => p.installed))
  const shown = $derived(installed.find((p) => p.index === side))
  const models = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const source = words.length ? installed : installed.filter((p) => p.index === side)
    return source.flatMap((p) =>
      (p.models.length ? p.models : [{ id: '', label: 'CLI default', efforts: [] }])
        .filter((m) =>
          words.every((w) => (p.name + ' ' + m.label + ' ' + m.id).toLowerCase().includes(w))
        )
        .map((m) => ({ provider: p.index, model: m }))
    )
  })
  function choose(provider: number, model: Model) {
    const effort = model.efforts.includes(settings.effort) ? settings.effort : (model.effort ?? '')
    void chat.configure({ provider, model: model.id, effort })
    open = false
    chat.focus()
  }
  export function show() {
    open = true
  }
</script>

<Popover.Root
  bind:open
  onOpenChange={(value) => {
    if (!value) return
    side = provider?.installed ? settings.provider : (installed[0]?.index ?? -1)
    query = ''
    index = 0
  }}
>
  <Popover.Trigger
    class="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm text-secondary-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent"
    aria-label="Model: {label}"
    title="Model ({preferences.keys('model')})"
  >
    <img src={providerMarks[settings.provider]} alt="" class="size-4 shrink-0 object-contain" />
    <span class="truncate">{label}</span>
    <Chevron class="size-3.5 shrink-0 text-faint" />
  </Popover.Trigger>
  <Popover.Content
    align="start"
    side="top"
    class="flex h-80 w-[400px] max-w-[calc(100vw-24px)] overflow-hidden p-0"
  >
    <div class="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r py-1.5">
      {#each installed as p (p.index)}
        <button
          class={[
            'grid size-8 shrink-0 place-items-center rounded-md transition-colors',
            side === p.index && !query ? 'bg-selected' : 'hover:bg-accent'
          ]}
          aria-label={p.name}
          title={p.name}
          aria-pressed={side === p.index}
          onclick={() => {
            side = p.index
            query = ''
            index = 0
          }}><img src={providerMarks[p.index]} alt="" class="size-4.5 object-contain" /></button
        >
      {/each}
      <button
        class="sticky bottom-0 mt-auto grid size-8 shrink-0 bg-popover place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
        aria-label="Provider settings"
        onclick={() => {
          open = false
          app.settingsPage = 'providers'
        }}><Settings class="size-4" /></button
      >
    </div>
    <div class="flex min-w-0 grow flex-col">
      <label class="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <Search class="size-4 text-faint" />
        <!-- svelte-ignore a11y_autofocus -->
        <input
          autofocus
          bind:value={query}
          placeholder="Search models"
          class="w-full bg-transparent text-sm outline-none placeholder:text-faint"
          oninput={() => (index = 0)}
          onkeydown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              index = (index + (e.key === 'ArrowDown' ? 1 : -1) + models.length) % (models.length || 1)
            }
            if (e.key === 'Enter' && models[index]) {
              e.preventDefault()
              choose(models[index].provider, models[index].model)
            }
          }}
        />
      </label>
      <div class="min-h-0 grow overflow-y-auto p-1">
        {#if !query && !installed.length}
          <p in:fade class="p-3 text-sm text-muted-foreground">
            No providers are installed.
            <button
              class="text-foreground underline underline-offset-4"
              onclick={() => {
                open = false
                app.settingsPage = 'providers'
              }}>Open provider settings</button
            >
          </p>
        {:else if !query && shown?.auth === 'signin'}
          <p in:fade class="px-2 pt-2 pb-1 text-xs text-waiting">
            Sign in to {shown.name} to use these models.
          </p>
        {/if}
        {#each models as row, i (row.provider + ':' + row.model.id)}
          {@const current =
            row.provider === settings.provider &&
            row.model.id === (settings.model || provider?.default)}
          <button
            class={[
              'flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm',
              i === index ? 'bg-accent text-foreground' : 'text-secondary-foreground'
            ]}
            onpointermove={() => (index = i)}
            onclick={() => choose(row.provider, row.model)}
          >
            {#if query}<img
                transition:fade
                src={providerMarks[row.provider]}
                alt=""
                class="size-3.5 object-contain"
              />{/if}
            <span class="truncate" title={row.model.id}
              >{row.model.id
                ? modelName(row.model.label)
                : providerNames[row.provider] + ' default'}</span
            >
            {#if current}<Check class="ml-auto size-4" />{/if}
          </button>
        {:else}
          {#if query}<p transition:slide class="p-3 text-sm text-muted-foreground">
              No model matches “{query}”.
            </p>{/if}
        {/each}
      </div>
    </div>
  </Popover.Content>
</Popover.Root>
