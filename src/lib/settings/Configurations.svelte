<script lang="ts" module>
  export type Configuration = {
    id: string
    name: string
    model: string
    exe: string
    available: boolean
    launchMode?: string
  }
  export type Group = { active: string; enabled: boolean; entries: Configuration[] }
</script>

<script lang="ts">
  import Plus from '@lucide/svelte/icons/plus'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Folder from '@lucide/svelte/icons/folder-open'
  import { Button, Dialog, Field, Input, Select, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { modelName, providerNames } from '$lib/app/format'
  import Confirm from './Confirm.svelte'

  let {
    provider,
    launchModes,
    group,
    revision,
    act
  }: {
    provider: number
    launchModes?: string[]
    group: Group
    revision: number
    act: (op: string, payload?: Record<string, unknown>) => Promise<void>
  } = $props()

  let editing = $state<Configuration | 'new' | null>(null)
  let switching = $state<Configuration | null>(null)
  let removing = $state<Configuration | null>(null)
  let name = $state('')
  let model = $state('')
  let launchMode = $state('')
  let picked = $state<{ token: string; file: string } | null>(null)
  let busy = $state(false)
  let problem = $state('')
  const active = $derived(group.entries.find((e) => e.id === group.active)!)
  const file = $derived(picked?.file ?? (editing && editing !== 'new' ? editing.exe : active.exe))

  function edit(target: Configuration | 'new') {
    editing = target
    name = target === 'new' ? '' : target.name
    model = target === 'new' ? '' : target.model
    launchMode = (target === 'new' ? active : target).launchMode ?? ''
    picked = null
    problem = ''
  }
  async function pick(op: 'browse' | 'detect') {
    problem = ''
    try {
      picked = (await call('workspace', 'profiles', { provider, op, revision })) ?? picked
    } catch (error) {
      problem = (error as Error).message
    }
  }
  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (!name.trim() || busy || !editing) return
    busy = true
    problem = ''
    try {
      await act('save', {
        id: editing === 'new' ? null : editing.id,
        from: editing === 'new' ? group.active : editing.id,
        name: name.trim(),
        model: model.trim(),
        launchMode: launchMode || undefined,
        token: picked?.token
      })
      editing = null
    } catch (error) {
      problem = (error as Error).message
    } finally {
      busy = false
    }
  }
  const attempt = async (op: string, payload: Record<string, unknown>) => {
    try {
      await act(op, payload)
    } catch (error) {
      app.error(error)
    }
  }
</script>

<div>
  <div class="mb-1 flex items-center justify-between">
    <h3 class="text-xs font-medium text-muted-foreground">Configurations</h3>
    <Button variant="ghost" size="xs" disabled={group.entries.length >= 16} onclick={() => edit('new')}
      ><Plus />Add</Button
    >
  </div>
  <div role="radiogroup" aria-label="{providerNames[provider]} configuration" class="-mx-2">
    {#each group.entries as entry (entry.id)}
      {@const current = entry.id === group.active}
      <div
        animate:flip
        transition:slide
        class="group flex min-h-11 items-center gap-1 rounded-md pr-1 transition-colors hover:bg-muted"
      >
        <button
          role="radio"
          aria-checked={current}
          disabled={!current && !entry.available}
          title={!entry.available ? 'Choose an executable for this configuration first' : undefined}
          class="flex min-w-0 grow items-center gap-3 rounded-md px-2 py-1.5 text-left disabled:opacity-60"
          onclick={() => !current && (switching = entry)}
        >
          <span
            class={[
              'grid size-4 shrink-0 place-items-center rounded-full',
              current ? 'bg-primary' : 'shadow-[inset_0_0_0_1.5px_var(--faint)]'
            ]}
            >{#if current}<span transition:fade class="size-1.5 rounded-full bg-primary-foreground"
              ></span>{/if}</span
          >
          <span class="min-w-0">
            <span class="flex items-baseline gap-2 text-sm"
              ><span class="truncate">{entry.name}</span>{#if entry.model}<span
                  transition:fade
                  class="truncate text-xs text-muted-foreground"
                  title={entry.model}>{modelName(entry.model)}</span
                >{/if}</span
            >
            <span
              class={[
                'block truncate font-mono text-2xs',
                entry.available ? 'text-faint' : 'text-waiting'
              ]}
              title={entry.exe}
              >{entry.exe ? (entry.available ? '' : 'Missing: ') + entry.exe : 'No executable'}</span
            >
          </span>
        </button>
        <span
          class="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
        >
          <Tip text="Edit"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Edit {entry.name}"
                onclick={() => edit(entry)}><Pencil /></Button
              >{/snippet}</Tip
          >
          {#if !current}<Tip text="Remove"
              >{#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove {entry.name}"
                  onclick={() => (removing = entry)}><Trash /></Button
                >{/snippet}</Tip
            >{/if}
        </span>
      </div>
    {/each}
  </div>
</div>

{#if editing}
  <Dialog
    title={(editing === 'new' ? 'Add ' : 'Edit ') + providerNames[provider] + ' configuration'}
    close={() => (editing = null)}
  >
    <form id="configuration" class="flex flex-col gap-4" onsubmit={save}>
      <Field label="Name"
        >{#snippet children(id)}<Input
            {id}
            data-autofocus
            bind:value={name}
            maxlength={48}
            autocomplete="off"
            placeholder="Work"
          />{/snippet}</Field
      >
      <Field
        label="Model"
        hint="Used when a thread has not chosen one. Leave empty for the model the tool picks."
      >
        {#snippet children(id)}
          <Input
            {id}
            bind:value={model}
            maxlength={120}
            class="font-mono"
            list="{id}-models"
            autocomplete="off"
            spellcheck="false"
            placeholder="CLI default"
          />
          <datalist id="{id}-models"
            >{#each app.providers.find((p) => p.index === provider)?.models ?? [] as item (item.id)}<option
                value={item.id}>{modelName(item.label)}</option
              >{/each}</datalist
          >
        {/snippet}
      </Field>
      {#if launchModes}
        <Field label="ACP launch arguments" hint="Match the local agent's registry entry.">
          {#snippet children(id)}
            <Select
              {id}
              bind:value={launchMode}
              options={launchModes.map((value) => ({ value, label: value }))}
            />
          {/snippet}
        </Field>
      {/if}
      <Field label="Executable">
        {#snippet children(id)}
          <p
            {id}
            class="flex min-h-8 items-center rounded-md bg-well px-2.5 py-1.5 font-mono text-xs [overflow-wrap:anywhere] select-text"
          >
            {file || 'None chosen'}
          </p>
          <div class="-ml-2 flex gap-1">
            <Button variant="ghost" size="sm" onclick={() => pick('browse')}
              ><Folder />Choose a file</Button
            >
            <Button variant="ghost" size="sm" onclick={() => pick('detect')}>Find it for me</Button>
          </div>
        {/snippet}
      </Field>
      {#if problem}<p in:fade class="text-sm text-destructive" role="alert">{problem}</p>
      {:else if editing !== 'new' && editing.id === group.active && (picked || model.trim() !== editing.model || launchMode !== (editing.launchMode ?? ''))}
        <p in:fade class="text-xs text-muted-foreground">
          Saving ends open {providerNames[provider]} sessions and pauses its scheduled tasks.
        </p>
      {/if}
    </form>
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (editing = null)}>Cancel</Button>
      <Button type="submit" form="configuration" disabled={!name.trim() || busy}
        >{editing === 'new' ? 'Add' : 'Save'}</Button
      >
    {/snippet}
  </Dialog>
{/if}
{#if switching}
  {@const target = switching}
  <Confirm
    title="Switch to {target.name}?"
    text="Every project uses it from now on. Open {providerNames[
      provider
    ]} sessions end and its scheduled tasks pause."
    action="Switch"
    run={() => attempt('activate', { id: target.id })}
    close={() => (switching = null)}
  />
{/if}
{#if removing}
  {@const target = removing}
  <Confirm
    title="Remove {target.name}?"
    text="The executable stays on this computer."
    action="Remove"
    danger
    run={() => attempt('remove', { id: target.id })}
    close={() => (removing = null)}
  />
{/if}
