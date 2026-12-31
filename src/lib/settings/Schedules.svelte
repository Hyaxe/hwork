<script lang="ts">
  import { onMount } from 'svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import Pause from '@lucide/svelte/icons/pause'
  import Play from '@lucide/svelte/icons/play'
  import Trash from '@lucide/svelte/icons/trash-2'
  import { Button, Dialog, Field, Input, Select, Textarea, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import { providerMarks, providerNames, until } from '$lib/app/format'
  import Confirm from './Confirm.svelte'
  import Section from './Section.svelte'

  type Job = {
    id: string
    thread: string
    provider: number
    prompt: string
    cadence: string
    due: number
    enabled: number
    note: string
    last_at: number | null
    lastStep: string | null
  }
  const cadences: Record<string, string> = {
    once: 'Once',
    hourly: 'Every hour',
    daily: 'Every day',
    weekly: 'Every week'
  }
  let jobs = $state<Job[]>()
  let editing = $state<Job | 'new' | null>(null)
  let removing = $state<Job | null>(null)
  let thread = $state('')
  let provider = $state(0)
  let prompt = $state('')
  let cadence = $state('daily')
  let due = $state('')
  let busy = $state(false)
  let problem = $state('')
  /** The open thread can be scheduled even while it is empty and out of the list. */
  const threads = $derived(
    app.rows.filter((t) => !t.archived && !t.owner && (t.stage !== 'blank' || t.id === app.selected))
  )

  const request = (op: string, payload: Record<string, unknown> = {}) =>
    call<Job[]>('workspace', 'schedule', { op, ...payload })
  onMount(() => {
    const load = () =>
      request('list').then(
        (rows) => (jobs = rows),
        () => (jobs ??= [])
      )
    void load()
    const timer = setInterval(() => !busy && void load(), 10000)
    return () => clearInterval(timer)
  })
  function edit(job: Job | 'new') {
    const known = job === 'new' ? undefined : job
    editing = job
    problem = ''
    thread = known?.thread ?? threads.find((t) => t.id === app.selected)?.id ?? threads[0]?.id ?? ''
    const current = app.rows.find((t) => t.id === thread)?.provider
    provider =
      known?.provider ??
      app.providers.find((p) => p.installed && p.index === current)?.index ??
      app.providers.find((p) => p.installed)?.index ??
      0
    prompt = known?.prompt ?? ''
    cadence = known?.cadence ?? 'daily'
    // Next full hour, in the local form that the input expects.
    const at = new Date(Math.max(known?.due ?? 0, Math.ceil((Date.now() + 60000) / 3600000) * 3600000))
    due = new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  }
  async function act(op: string, payload: Record<string, unknown>) {
    try {
      jobs = await request(op, payload)
    } catch (error) {
      app.error(error)
    }
  }
  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (busy || !editing) return
    busy = true
    problem = ''
    const time = new Date(due).getTime()
    try {
      jobs =
        editing === 'new'
          ? await request('create', { thread, provider, prompt, cadence, due: time })
          : await request('enable', { job: editing.id, due: time })
      editing = null
    } catch (error) {
      const text = (error as Error).message
      if (text !== 'Schedule cancelled.') problem = text
    } finally {
      busy = false
    }
  }
  function next(job: Job) {
    if (job.enabled) return 'Next in ' + until(job.due, app.now)
    if (job.note === 'Started') return 'Finished'
    return job.note
  }
</script>

<Section
  title="Scheduled tasks"
  text="Read-only agents that run while hwork is open. Missed runs are skipped."
>
  {#snippet actions()}<Button
      variant="ghost"
      size="sm"
      disabled={!threads.length}
      onclick={() => edit('new')}><Plus />New task</Button
    >{/snippet}
  {#each jobs ?? [] as job (job.id)}
    {@const row = app.rows.find((t) => t.id === job.thread)}
    <div animate:flip transition:slide class="group flex min-h-14 items-center gap-3 py-2">
      <img
        src={providerMarks[job.provider]}
        alt={providerNames[job.provider]}
        class={['size-4 object-contain', !job.enabled && 'opacity-40']}
      />
      <div class="min-w-0 grow">
        <p class={['truncate text-sm', !job.enabled && 'text-muted-foreground']} title={job.prompt}>
          {job.prompt}
        </p>
        <p class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {#if row}<button
              in:fade
              class="min-w-0 truncate hover:text-foreground hover:underline hover:underline-offset-4"
              onclick={() => app.open(row.id)}
              >{row.folder ? app.projectName(row.folder) + ' / ' : ''}{row.title}</button
            >{:else}<span in:fade>Missing thread</span>{/if}
          {#if job.last_at && job.lastStep}<span transition:fade class="shrink-0 text-faint"
              >· Last run {job.lastStep.toLowerCase()}</span
            >{/if}
        </p>
      </div>
      <span
        class="flex opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      >
        {#if job.enabled}
          <Tip text="Pause"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Pause task"
                onclick={() => act('pause', { job: job.id })}><Pause /></Button
              >{/snippet}</Tip
          >
        {:else}
          <Tip text="Schedule again"
            >{#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="Schedule again"
                disabled={!row || !!row.archived}
                onclick={() => edit(job)}><Play /></Button
              >{/snippet}</Tip
          >
        {/if}
        <Tip text="Remove"
          >{#snippet children({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label="Remove task"
              onclick={() => (removing = job)}><Trash /></Button
            >{/snippet}</Tip
        >
      </span>
      <div class="shrink-0 text-right text-xs">
        <p class="text-secondary-foreground">{cadences[job.cadence] ?? job.cadence}</p>
        <p
          class="max-w-40 truncate text-faint tabular"
          title={job.enabled ? new Date(job.due).toLocaleString() : job.note}
        >
          {next(job)}
        </p>
      </div>
    </div>
  {:else}<p class="py-3.5 text-sm text-muted-foreground">
      {jobs ? 'No tasks yet. Use one for a daily summary of new commits, for example.' : 'Loading…'}
    </p>{/each}
</Section>

{#if editing}
  <Dialog
    title={editing === 'new' ? 'New scheduled task' : 'Schedule again'}
    close={() => (editing = null)}
  >
    <form id="schedule" class="flex flex-col gap-4" onsubmit={save}>
      <Field
        label="What should the agent do?"
        hint="It can read the project but not change it, and it does not see the thread's messages."
      >
        {#snippet children(id)}<Textarea
            {id}
            data-autofocus
            rows={4}
            maxlength={600}
            required
            disabled={editing !== 'new'}
            bind:value={prompt}
            placeholder="Review the commits since yesterday and list anything risky."
          />{/snippet}
      </Field>
      <Field label="Thread">
        {#snippet children(id)}<Select
            {id}
            disabled={editing !== 'new'}
            bind:value={thread}
            options={threads.map((t) => ({
              value: t.id,
              label: (t.folder ? app.projectName(t.folder) + ' / ' : '') + t.title
            }))}
          />{/snippet}
      </Field>
      <div class="grid grid-cols-2 gap-3">
        <Field label="Provider"
          >{#snippet children(id)}<Select
              {id}
              disabled={editing !== 'new'}
              bind:value={provider}
              options={app.providers
                .filter((p) => p.installed || (editing !== 'new' && p.index === provider))
                .map(({ name: label, index: value }) => ({
                  label,
                  value,
                  icon: providerMarks[value]
                }))}
            />{/snippet}</Field
        >
        <Field label="Repeat"
          >{#snippet children(id)}<Select
              {id}
              disabled={editing !== 'new'}
              bind:value={cadence}
              options={Object.entries(cadences).map(([value, label]) => ({ value, label }))}
            />{/snippet}</Field
        >
      </div>
      <Field label="First run"
        >{#snippet children(id)}<Input
            {id}
            type="datetime-local"
            required
            bind:value={due}
          />{/snippet}</Field
      >
      {#if problem}<p transition:fade class="text-sm text-destructive" role="alert">{problem}</p>{/if}
    </form>
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (editing = null)}>Cancel</Button>
      <Button type="submit" form="schedule" disabled={busy || !prompt.trim() || !thread || !due}
        >Review…</Button
      >
    {/snippet}
  </Dialog>
{/if}
{#if removing}
  {@const job = removing}
  <Confirm
    title="Remove this task?"
    text="Runs that already started stay in their thread."
    action="Remove"
    danger
    run={() => act('remove', { job: job.id })}
    close={() => (removing = null)}
  />
{/if}
