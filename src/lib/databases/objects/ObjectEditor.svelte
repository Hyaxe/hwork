<script module lang="ts">
  class Draft {
    original = $state.raw<Definition>()
    current = $state<Definition>()
    users = $state.raw<string[]>([])
    busy = $state(false)
    error = $state('')
  }
  const drafts = new WeakMap<ObjectTab, Draft>()
</script>

<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { Button, Input, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import Routine from '../explorer/Routine.svelte'
  import { databases, dismissed, objectNames, type ObjectTab } from '../state.svelte'
  import type { Profile } from '../types'
  import { initial, readRequest, writeRequest, type Definition, type Kind } from './objects'
  import TableDesigner from './TableDesigner.svelte'
  import ChangeBar from './ChangeBar.svelte'
  import Body from './Body.svelte'
  import Details from './Details.svelte'
  let { tab, profile }: { tab: ObjectTab; profile: Profile } = $props()
  const draft = untrack(() => drafts.get(tab) ?? new Draft())
  const session = $derived(databases.session(tab.connection)!)
  const can = $derived(session.can)
  const kind = $derived(tab.type as Kind)
  const d = $derived(draft.current)
  const dirty = $derived(!!d && JSON.stringify(d) !== JSON.stringify(draft.original))
  const hasBody = $derived(kind !== 'userType' && kind !== 'sequence')
  const runnable = $derived(kind === 'function' || kind === 'routine')
  const hasDetails = $derived(
    !['view', 'materializedView'].includes(kind) ||
      can.definer ||
      can.viewSqlSecurity ||
      can.viewUpdateOption ||
      can.viewAlgorithm
  )
  const title = $derived(kind === 'function' ? can.functionTerm : objectNames[kind])
  let asking = $state(false),
    show = $state(untrack(() => !tab.name && ['trigger', 'scheduler'].includes(tab.type)))
  $effect(() => {
    if (tab.type === 'table') return
    tab.modified = dirty
    if (dirty || draft.busy) drafts.set(tab, draft)
    else drafts.delete(tab)
  })
  function discard() {
    draft.current = structuredClone(draft.original)
    draft.error = ''
  }
  const message = (e: unknown) => (dismissed(e) ? '' : e instanceof Error ? e.message : String(e))
  async function load() {
    draft.error = ''
    try {
      await session.open(tab.schema)
      let data = initial(
        kind,
        tab.schema,
        can,
        tab.table || session.schema(tab.schema)?.tables?.[0]?.name
      )
      if (tab.name) {
        const request = readRequest(kind, tab.schema, tab.name, can.triggerTableInName ? tab.table : '')
        const found = await session.ask<Definition>(request.channel, request.args)
        if (!found) throw Error('Object not found. Refresh the schema and try again.')
        data = { ...found, schema: tab.schema }
      }
      if (can.definer) {
        const users = await session
          .ask<{ name: string; host: string }[]>('get-users-list')
          .catch(() => [])
        draft.users = users.map((u) => '`' + u.name + '`@`' + u.host + '`')
      }
      draft.original = data
      discard()
    } catch (e) {
      draft.error = message(e)
    }
  }
  onMount(() => {
    if (tab.type !== 'table' && !d) void load()
  })
  async function save() {
    if (!d || !draft.original || draft.busy || profile.readonly || !dirty) return
    if (!d.name.trim() || (hasBody && !d.sql?.trim())) {
      draft.error = 'Enter a name' + (hasBody ? ' and SQL' : '') + '.'
      return
    }
    if (kind === 'trigger' && (!d.table || !d.event?.length)) {
      draft.error = 'Choose a table and an event.'
      return
    }
    draft.busy = true
    draft.error = ''
    try {
      const request = writeRequest(kind, d, draft.original)
      await session.ask(request.channel, request.args)
      tab.name = d.name
      if (kind === 'trigger') tab.table = d.table ?? ''
      draft.original = $state.snapshot(d)
      tab.modified = false
      drafts.delete(tab)
      await session.read([tab.schema])
      await load()
    } catch (e) {
      draft.error = message(e)
    } finally {
      draft.busy = false
    }
  }
  function run() {
    if (!runnable || !tab.name || dirty || draft.busy) return
    asking = true
  }
</script>

{#if tab.type === 'table'}
  <TableDesigner
    connection={tab.connection}
    schema={tab.schema}
    table={tab.name}
    created={(name) => (tab.name = name)}
    modified={(v) => (tab.modified = v)}
  />
{:else if !d}
  <div in:fade class="m-auto flex items-center gap-2 text-sm">
    {#if draft.error}{draft.error}<Button variant="secondary" onclick={load}>Try again</Button
      >{:else}<Spinner />Loading {title}...{/if}
  </div>
{:else}
  <div in:fade class="flex min-h-0 grow flex-col text-sm">
    <div class="flex min-h-0 grow flex-col" inert={draft.busy}>
      <div class="flex shrink-0 items-center gap-2 border-b px-3 py-2">
        <label class="flex min-w-0 items-center gap-3 text-muted-foreground"
          ><span class="whitespace-nowrap first-letter:uppercase">{title} name</span><Input
            aria-label="Object name"
            placeholder="Name"
            class="max-w-72 font-mono"
            bind:value={d.name}
          /></label
        >
        {#if hasDetails && hasBody}<Button
            size="sm"
            variant={show ? 'secondary' : 'ghost'}
            onclick={() => (show = !show)}
            >{kind === 'trigger'
              ? 'Trigger options'
              : kind === 'scheduler'
                ? 'Schedule'
                : runnable
                  ? 'Parameters and options'
                  : 'Options'}</Button
          >{/if}
        {#if runnable && tab.name}<Button
            size="sm"
            class="ml-auto"
            variant="secondary"
            disabled={dirty}
            onclick={run}>Run</Button
          >{/if}
      </div>
      {#if hasDetails && (!hasBody || show)}
        <div class={hasBody ? 'max-h-[45%] overflow-auto border-b' : 'grow overflow-auto'}>
          <Details {d} {session} {kind} existing={!!tab.name} users={draft.users} />
        </div>
      {/if}
      {#if hasBody}
        <div class="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
          {kind === 'function' && can.functionHeaderInSql
            ? 'Macro parameters and body'
            : kind === 'view' || kind === 'materializedView'
              ? 'Select statement'
              : 'SQL body'}
        </div>
        {#key d}<Body {d} engine={profile.engine} {save} {run} />{/key}
      {/if}
    </div>
    <ChangeBar
      {dirty}
      {save}
      {discard}
      busy={draft.busy}
      error={draft.error}
      disabled={profile.readonly}
    />
  </div>
  {#if asking}
    <Routine
      {session}
      schema={tab.schema}
      name={tab.name}
      procedure={kind === 'routine'}
      close={() => (asking = false)}
    />
  {/if}
{/if}
