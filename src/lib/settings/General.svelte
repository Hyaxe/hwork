<script lang="ts">
  import { onMount } from 'svelte'
  import { Button, Select, Skeleton, Switch } from '$lib/ui'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { modelName, providerMarks, providerNames } from '$lib/app/format'
  import type { Access, Settings } from '$lib/app/types'
  import { preferences, type SendKey } from './preferences.svelte'
  import Row from './Row.svelte'
  import Section from './Section.svelte'

  const access: Record<Access, { label: string; hint: string }> = {
    plan: { label: 'Plan', hint: 'Reads and proposes. Changes nothing.' },
    ask: { label: 'Ask first', hint: 'Asks before edits and commands.' },
    edits: { label: 'Auto edit', hint: 'Edits files. Asks before risky commands.' },
    full: { label: 'Full access', hint: 'Runs anything without asking.' }
  }
  const efforts: Record<string, string> = { xhigh: 'Extra high' }
  const effortName = (id: string) => efforts[id] ?? id[0].toUpperCase() + id.slice(1)

  let defaults = $state<Settings>()
  let titles = $state(true)
  let learn = $state(false)
  type Captures = 'off' | 'request' | 'changes'
  let captures = $state<Captures>('request')
  const provider = $derived(app.providers.find((p) => p.index === defaults?.provider))
  const model = $derived(provider?.models.find((m) => m.id === (defaults?.model || provider?.default)))
  const models = $derived([
    {
      value: '',
      label: provider?.default ? 'CLI default (' + modelName(provider.default) + ')' : 'CLI default'
    },
    ...(provider?.models ?? []).map((m) => ({ value: m.id, label: modelName(m.label), title: m.id })),
    // A model the catalog no longer lists stays visible instead of looking unset.
    ...(defaults?.model && !provider?.models.some((m) => m.id === defaults!.model)
      ? [{ value: defaults.model, label: modelName(defaults.model), title: defaults.model }]
      : [])
  ])
  onMount(async () => {
    try {
      defaults = await call<Settings>('workspace', 'defaults')
      titles = await call<boolean>('workspace', 'titles')
      learn = await call<boolean>('workspace', 'learnDefault')
      captures = await call<Captures>('workspace', 'captures')
    } catch (error) {
      app.error(error)
    }
  })
  async function save(patch: Partial<Settings>) {
    const before = defaults
    defaults = { ...defaults!, ...patch }
    try {
      defaults = await call<Settings>('workspace', 'defaults', patch)
    } catch (error) {
      defaults = before
      app.error(error)
    }
  }

  async function startLearning(value: boolean) {
    learn = value
    try {
      learn = await call<boolean>('workspace', 'learnDefault', { value })
    } catch (error) {
      learn = !value
      app.error(error)
    }
  }
  async function takePictures(value: Captures) {
    const before = captures
    captures = value
    try {
      captures = await call<Captures>('workspace', 'captures', { value })
    } catch (error) {
      captures = before
      app.error(error)
    }
  }
  async function writeTitles(value: boolean) {
    titles = value
    try {
      titles = await call<boolean>('workspace', 'titles', { value })
    } catch (error) {
      titles = !value
      app.error(error)
    }
  }

  let permission = $state('Notification' in window ? Notification.permission : 'denied')
  const allowed = $derived(preferences.values.notifications && permission === 'granted')
  async function notify(on: boolean) {
    if (on && permission !== 'granted') {
      permission = 'Notification' in window ? await Notification.requestPermission() : 'denied'
      if (permission !== 'granted') return
    }
    preferences.set({ notifications: on })
  }
  const release = $derived(app.release)
  const releaseHint = $derived.by(() => {
    if (!release) return
    if (!release.supported) return 'This copy does not update itself. The one from the installer does.'
    switch (release.phase) {
      case 'checking':
        return 'Checking for a new version.'
      case 'downloading':
        return 'Downloading ' + release.latest + ', ' + release.percent + '%.'
      case 'ready':
        return release.latest + ' is ready. Restarting waits for replies and closes open terminals.'
      case 'waiting':
        return (
          release.latest +
          ' installs after ' +
          (release.replies === 1 ? '1 reply ends.' : release.replies + ' replies end.')
        )
      case 'installing':
        return 'Installing ' + release.latest + '. hwork opens again in a moment.'
      case 'failed':
        return release.error ?? undefined
    }
    return 'Looks for a new version on GitHub every few hours and downloads it. You choose when to restart.'
  })
  const sending: { value: SendKey; label: string }[] = [
    { value: 'enter', label: 'Enter' },
    { value: 'mod-enter-multiline', label: 'Enter, or Ctrl Enter after a line break' },
    { value: 'mod-enter', label: 'Ctrl Enter' }
  ]
</script>

<Section
  title="New threads"
  text="A new thread starts with these. Changing the model or access inside a thread changes them too."
>
  {#if defaults}
    <Row id="default-provider" label="Provider">
      <Select
        aria-label="Default provider"
        class="w-60"
        value={defaults.provider}
        onChange={(value) => save({ provider: Number(value) })}
        options={providerNames.map((label, value) => ({
          value,
          label:
            label +
            (app.providers.find((p) => p.index === value)?.installed === false
              ? ' (not installed)'
              : ''),
          icon: providerMarks[value]
        }))}
      />
    </Row>
    <Row id="default-model" label="Model">
      <Select
        aria-label="Default model"
        class="w-60"
        value={defaults.model}
        onChange={(value) => {
          const next = provider?.models.find((m) => m.id === (value || provider?.default))
          save({
            model: String(value),
            effort: next?.efforts.includes(defaults!.effort) ? defaults!.effort : ''
          })
        }}
        options={models}
      />
    </Row>
    {#if model?.efforts.length}
      <Row id="default-effort" label="Reasoning effort">
        <Select
          aria-label="Default reasoning effort"
          class="w-60"
          value={defaults.effort}
          onChange={(value) => save({ effort: String(value) })}
          options={[
            {
              value: '',
              label: model.effort
                ? 'Model default (' + effortName(model.effort).toLowerCase() + ')'
                : 'Model default'
            },
            ...model.efforts.map((value) => ({ value, label: effortName(value) }))
          ]}
        />
      </Row>
    {/if}
    <Row id="default-access" label="Access" hint={access[defaults.access].hint}>
      <Select
        aria-label="Default access"
        class="w-60"
        value={defaults.access}
        onChange={(value) => save({ access: value as Access })}
        options={Object.entries(access).map(([value, { label }]) => ({ value, label }))}
      />
    </Row>
  {:else}
    {#each [1, 2, 3] as row (row)}<div class="flex h-12 items-center justify-between">
        <Skeleton class="h-4 w-24" /><Skeleton class="h-8 w-60" />
      </div>{/each}
  {/if}
  <Row
    id="learn"
    label="Start in Learn mode"
    hint="You decide without seeing what the model prefers, a tutor can explain the options, and a short quiz comes before a commit. The tutor and the quiz use your plan."
  >
    <Switch
      aria-label="Start new threads in Learn mode"
      bind:checked={() => learn, (on) => void startLearning(on)}
    />
  </Row>
  <Row
    id="captures"
    label="Pictures of local pages"
    hint="The model can look at a page on localhost in a hidden Chrome or Edge of its own, without your tabs or sign-ins. The picture goes to its provider."
  >
    <Select
      aria-label="Pictures of local pages"
      class="w-60"
      value={captures}
      onChange={(value) => void takePictures(value as Captures)}
      options={[
        { value: 'off', label: 'Never' },
        { value: 'request', label: 'When asked or needed' },
        { value: 'changes', label: 'Also after visible changes' }
      ]}
    />
  </Row>
</Section>

<Section title="Writing">
  <Row
    id="titles"
    label="Let the model name new threads"
    hint="Sends the first message once more to a small model of the same provider. Codex and Claude only."
  >
    <Switch
      aria-label="Let the model name new threads"
      bind:checked={() => titles, (on) => void writeTitles(on)}
    />
  </Row>
  <Row id="send-key" label="Send messages with" hint="Shift Enter always adds a line.">
    <Select
      aria-label="Send messages with"
      class="w-60"
      value={preferences.values.sendKey}
      onChange={(value) => preferences.set({ sendKey: value as SendKey })}
      options={sending}
    />
  </Row>
</Section>

<Section title="Notifications">
  <Row
    id="notifications"
    label="Tell me when a thread finishes or needs me"
    hint={permission === 'denied'
      ? 'Notifications are blocked for hwork. Allow them in your browser or in Windows notification settings, then try again.'
      : 'Shown only while hwork is in the background. They never include message text.'}
  >
    <Switch
      aria-label="Notifications"
      bind:checked={() => allowed, (on) => void notify(on)}
      disabled={permission === 'denied'}
    />
  </Row>
</Section>

{#if release}
  <Section title="Updates">
    <Row id="release" label="hwork {release.current}" hint={releaseHint}>
      {#if release.phase === 'ready'}
        <Button size="sm" onclick={() => app.installRelease()}>Restart to update</Button>
      {:else if release.phase === 'waiting'}
        <Button variant="ghost" size="sm" onclick={() => app.installRelease('cancel')}>Cancel</Button>
        <Button variant="secondary" size="sm" onclick={() => app.installRelease('install', true)}
          >Restart now</Button
        >
      {:else if release.supported}
        <Button
          variant="secondary"
          size="sm"
          disabled={!['idle', 'failed'].includes(release.phase)}
          onclick={() => app.checkRelease(true)}>Check for updates</Button
        >
      {/if}
    </Row>
  </Section>
{/if}
