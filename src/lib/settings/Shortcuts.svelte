<script lang="ts">
  import Search from '@lucide/svelte/icons/search'
  import Undo from '@lucide/svelte/icons/undo-2'
  import X from '@lucide/svelte/icons/x'
  import { Button, Tip } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import {
    actions,
    assign,
    chordOf,
    fixed,
    keyLabel,
    keysFor,
    ownersOf,
    refusal,
    actionIds,
    type Action
  } from './shortcuts'
  import { preferences } from './preferences.svelte'
  import Section from './Section.svelte'

  let query = $state('')
  let recording = $state<Action | null>(null)
  let pending = $state<{ chord: string; owner: Action } | null>(null)
  let problem = $state('')
  const bindings = $derived(preferences.values.bindings)
  const words = $derived(query.toLowerCase().replaceAll('+', ' ').split(/\s+/).filter(Boolean))
  const hit = (...text: string[]) =>
    words.every((w) => text.join(' ').toLowerCase().replaceAll('+', ' ').includes(w))
  const shown = $derived(
    actionIds.filter((id) => hit(actions[id].label, actions[id].group, ...keysFor(id, bindings)))
  )
  const groups = $derived([...new Set(shown.map((id) => actions[id].group as string))])
  const reference = $derived(fixed.filter((f) => hit(f.label, f.keys, f.where)))
  const changed = (id: Action) =>
    bindings[id] !== undefined && bindings[id]!.join() !== actions[id].keys.join()

  const start = (id: Action) => ((recording = id), (pending = null), (problem = ''))
  const stop = () => ((recording = null), (pending = null), (problem = ''))
  function use(id: Action, chord: string) {
    preferences.set({ bindings: assign(id, chord, bindings) })
    stop()
  }
  function reset(id: Action) {
    const next = { ...bindings }
    delete next[id]
    // A default key may meanwhile belong to another action, which then loses it.
    let result = next
    for (const chord of actions[id].keys)
      for (const owner of ownersOf(chord, next))
        if (owner !== id)
          result = { ...result, [owner]: keysFor(owner, result).filter((key) => key !== chord) }
    preferences.set({ bindings: result })
    stop()
  }
  function press(event: KeyboardEvent) {
    if (!recording) return
    if (event.key === 'Tab') return stop()
    // Enter and Space still press the Replace button once a conflict is shown.
    if (pending && (event.key === 'Enter' || event.key === ' ') && !event.ctrlKey) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.key === 'Escape') return stop()
    const chord = chordOf(event)
    if (!chord) {
      if (event.key.length === 1) problem = 'Add Ctrl or Alt.'
      return
    }
    pending = null
    problem = refusal(chord)
    if (problem) return
    const owner = ownersOf(chord, bindings).find((id) => id !== recording)
    if (owner) pending = { chord, owner }
    else use(recording, chord)
  }
</script>

<svelte:window onkeydowncapture={press} onblur={stop} />

<div id="shortcut-list" class="mb-7 flex items-center gap-2">
  <label class="flex h-8 grow items-center gap-2 rounded-md bg-muted px-2.5">
    <Search class="size-4 text-faint" />
    <input
      bind:value={query}
      placeholder="Search by name or key"
      aria-label="Search shortcuts"
      spellcheck="false"
      class="min-w-0 grow bg-transparent text-sm outline-none placeholder:text-faint"
    />
  </label>
  {#if Object.keys(bindings).length}<Button
      variant="ghost"
      onclick={() => (preferences.set({ bindings: {} }), stop())}>Reset all</Button
    >{/if}
</div>

{#each groups as group (group)}
  <Section title={group}>
    {#each shown.filter((id) => actions[id].group === group) as id (id)}
      {@const keys = keysFor(id, bindings)}
      <div class="group flex min-h-11 items-center gap-3 py-1.5">
        <div class="min-w-0 grow">
          <p class="text-sm">{actions[id].label}</p>
          {#if recording === id && pending}
            <p in:fade class="mt-0.5 text-xs text-waiting" role="alert">
              {keyLabel(pending.chord)} is used by “{actions[pending.owner].label}”.
            </p>
          {:else if recording === id && problem}<p
              in:fade
              class="mt-0.5 text-xs text-destructive"
              role="alert"
            >
              {problem}
            </p>{/if}
        </div>
        {#if recording === id}
          {#if pending}
            <Button size="sm" onclick={() => use(id, pending!.chord)}>Replace</Button>
          {:else}<span
              in:fade
              data-recording
              class="flex h-7 items-center rounded-md px-2.5 text-xs text-secondary-foreground shadow-[inset_0_0_0_1px_var(--ring)]"
              role="status">Press keys…</span
            >{/if}
          <Button variant="ghost" size="sm" onclick={stop}>Cancel</Button>
        {:else}
          <span
            in:fade
            class="flex items-center opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
          >
            {#if changed(id)}
              <Tip text="Reset to {actions[id].keys.map(keyLabel).join(' or ')}">
                {#snippet children({ props })}<Button
                    {...props}
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Reset {actions[id].label}"
                    onclick={() => reset(id)}><Undo /></Button
                  >{/snippet}
              </Tip>
            {/if}
            {#if keys.length}
              <Tip text="Remove key">
                {#snippet children({ props })}<Button
                    {...props}
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove key from {actions[id].label}"
                    onclick={() => preferences.set({ bindings: { ...bindings, [id]: [] } })}
                    ><X /></Button
                  >{/snippet}
              </Tip>
            {/if}
          </span>
          <button
            in:fade
            class="flex items-center gap-1.5 rounded-md"
            aria-label="Change key for {actions[id].label}, now {keys.map(keyLabel).join(' or ') ||
              'none'}"
            onclick={() => start(id)}
          >
            {#each keys as key (key)}<kbd
                class="flex h-7 items-center rounded-md bg-muted px-2.5 font-sans text-xs text-secondary-foreground transition-colors hover:bg-accent hover:text-foreground"
                >{keyLabel(key)}</kbd
              >
            {:else}<span
                class="flex h-7 items-center rounded-md px-2.5 text-xs text-faint transition-colors hover:bg-accent hover:text-foreground"
                >Add key</span
              >{/each}
          </button>
        {/if}
      </div>
    {/each}
  </Section>
{/each}
{#if reference.length}
  <Section title="Fixed" text="These work inside one part of hwork and cannot change.">
    {#each reference as item (item.label)}
      <div class="flex min-h-10 items-center gap-3 text-sm">
        <span>{item.label}</span><span class="text-xs text-faint">{item.where}</span>
        <kbd class="ml-auto px-2.5 font-sans text-xs text-muted-foreground">{keyLabel(item.keys)}</kbd>
      </div>
    {/each}
  </Section>
{/if}
{#if !shown.length && !reference.length}<p
    transition:slide
    class="py-8 text-center text-sm text-muted-foreground"
  >
    No shortcut matches “{query}”.
  </p>{/if}
