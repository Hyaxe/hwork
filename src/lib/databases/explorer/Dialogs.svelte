<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import type { CollationInfos } from 'common/interfaces/antares'
  import type { AttachedDatabase } from 'common/interfaces/attachedDatabases'
  import type { ServerExtension } from 'common/interfaces/extensions'
  import { Button, Dialog, Field, Input, Select, Spinner, Switch } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { call } from '$lib/api'
  import { chooseFile } from '../engine'
  import { databases, dismissed, type Dialog as Request } from '../state.svelte'
  import type { Profile } from '../types'
  import Window from './Window.svelte'
  let {
    dialog,
    close
  }: { dialog: Extract<Request, { kind: 'schema' | 'attach' | 'extensions' }>; close: () => void } =
    $props()
  const { connection, kind } = untrack(() => dialog)
  const original = untrack(() => (dialog.kind === 'schema' ? dialog.schema : undefined))
  const profile = $derived(databases.profile(connection)!)
  const session = $derived(databases.session(connection)!)
  const title = $derived(
    kind === 'schema'
      ? original
        ? 'Edit schema'
        : 'New schema'
      : kind === 'attach'
        ? 'Attached databases'
        : 'Extensions'
  )
  let name = $state(original ?? '')
  let collation = $state('')
  let collations = $state.raw<CollationInfos[]>([])
  let attached = $state.raw<AttachedDatabase[]>([])
  let extensions = $state.raw<ServerExtension[]>([])
  let file = $state('')
  let error = $state('')
  let busy = $state(false)
  let remember = $state(true)
  let search = $state('')
  const saved = $derived(profile.attached ?? [])
  const remembered = $derived(profile.extensions ?? [])
  const files = $derived([
    ...attached,
    ...saved.filter((s) => !attached.some((a) => a.name === s.name))
  ])
  const results = $derived(
    extensions.filter((e) =>
      [e.name, e.description, ...e.aliases]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    )
  )
  async function work(fn: () => Promise<void>) {
    if (busy) return
    busy = true
    error = ''
    try {
      await fn()
    } catch (e) {
      if (!dismissed(e)) error = (e as Error).message
    } finally {
      busy = false
    }
  }
  async function load() {
    if (kind === 'schema' && session.can.collations) {
      collations = await session.ask('get-collations')
      collation =
        (original
          ? await session.ask<string>('get-schema-collation', { database: original })
          : await session.ask<string>('get-default-collation')) || ''
    } else if (kind === 'attach') attached = await session.ask('get-attached-databases')
    else if (kind === 'extensions') extensions = await session.ask('get-extensions')
  }
  onMount(() => void work(load))
  async function save() {
    const schema = name.trim()
    await session.ask(original ? 'update-schema' : 'create-schema', {
      name: schema,
      collation,
      prevName: original
    })
    await session.read([schema])
    close()
  }
  async function refresh(changed?: Pick<Profile, 'attached' | 'extensions'>) {
    const loaded = [...session.loaded]
    if (changed) {
      await call('databases', 'edit', { id: connection, ...changed })
      await databases.refresh()
      if (profile.state === 'closed') session.reset()
      await session.connect()
    }
    await session.read(loaded)
    await load()
  }
  async function browse() {
    const path = await chooseFile({ title: 'Attach a database file' })
    if (!path) return
    file = path
    name =
      path
        .split(/[/\\]/)
        .pop()
        ?.replace(/\.[^.]+$/, '') ?? ''
  }
  async function attach() {
    const source = { name: name.trim(), file }
    await session.ask('attach-database', source)
    file = name = ''
    await refresh(
      remember ? { attached: [...saved.filter((s) => s.name !== source.name), source] } : undefined
    )
  }
  async function detach(target: string) {
    if (attached.some((a) => a.name === target)) await session.ask('detach-database', { name: target })
    await refresh(
      saved.some((a) => a.name === target)
        ? { attached: saved.filter((a) => a.name !== target) }
        : undefined
    )
  }
  async function loadExtension(extension: ServerExtension) {
    const { name, isInstalled, isCommunity } = extension
    await session.ask('load-extension', { name, isCommunity, canDownload: !isInstalled })
    await refresh(
      remember && !extension.isBuiltIn && !remembered.includes(name)
        ? { extensions: [...remembered, name] }
        : undefined
    )
  }
</script>

<Dialog {title} {close} description={profile.name}>
  <div class="flex flex-col gap-3 text-sm">
    {#if kind === 'schema'}
      <form
        id="schema"
        class="flex flex-col gap-3"
        onsubmit={(event) => {
          event.preventDefault()
          void work(save)
        }}
      >
        <Field label="Name"
          >{#snippet children(id)}<Input
              {id}
              data-autofocus
              readonly={!!original}
              bind:value={name}
            />{/snippet}</Field
        >
        {#if session.can.collations}<Field label="Collation"
            >{#snippet children(id)}<Select
                {id}
                class="w-full"
                options={collations.map((c) => ({ label: c.collation, value: c.collation }))}
                bind:value={collation}
              />{/snippet}</Field
          >{/if}
      </form>
    {:else}
      {#if !profile.readonly}
        <label class="flex items-center justify-between"
          >Remember on this connection<Switch bind:checked={remember} /></label
        >
        {#if remember}<p in:fade class="text-xs text-muted-foreground">
            Saving changes reconnects this database.
          </p>{/if}
      {/if}
      {#if kind === 'attach'}
        {#if !profile.readonly}
          <Field label="Database file"
            >{#snippet children(id)}<div class="flex gap-2">
                <Input
                  {id}
                  readonly
                  value={file}
                  class="font-mono text-xs"
                  placeholder="Choose a local file"
                /><Button variant="secondary" disabled={busy} onclick={() => work(browse)}
                  >Browse</Button
                >
              </div>{/snippet}</Field
          >
          {#if file}<div transition:slide>
              <Field label="Name"
                >{#snippet children(id)}<Input
                    {id}
                    maxlength={128}
                    bind:value={name}
                  />{/snippet}</Field
              >
            </div>{/if}
        {/if}
        {#if !files.length && !busy}<p in:fade class="text-muted-foreground">
            No attached databases
          </p>{/if}
        <Window items={files}
          >{#snippet children(entry)}
            <div class="flex items-center gap-3 border-t py-2">
              <div class="min-w-0 grow">
                <p class="truncate">{entry.name}</p>
                <p class="truncate font-mono text-xs text-muted-foreground" title={entry.file}>
                  {entry.file}
                </p>
              </div>
              {#if !profile.readonly}<Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onclick={() => work(() => detach(entry.name))}
                  >{attached.some((a) => a.name === entry.name) ? 'Detach' : 'Forget'}</Button
                >{/if}
            </div>
          {/snippet}</Window
        >
      {:else}
        <Input
          data-autofocus
          aria-label="Find extensions"
          placeholder="Find extensions"
          bind:value={search}
        />
        {#if !results.length && !busy}<p in:fade class="text-muted-foreground">
            No matching extensions
          </p>{/if}
        {#key search}
          <Window items={results}
            >{#snippet children(entry)}
              <div class="flex items-center gap-3 border-t py-2">
                <div class="min-w-0 grow">
                  <p>
                    {entry.name}{entry.isBuiltIn
                      ? ' · Built in'
                      : entry.isCommunity
                        ? ' · Community'
                        : ''}{entry.isLoaded ? ' · Loaded' : ''}
                  </p>
                  <p class="text-xs text-muted-foreground">{entry.description}</p>
                </div>
                {#if !profile.readonly}
                  {#if remembered.includes(entry.name)}<Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onclick={() =>
                        work(() => refresh({ extensions: remembered.filter((n) => n !== entry.name) }))}
                      >Forget</Button
                    >{/if}
                  {#if !entry.isLoaded}<Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || (remember && remembered.length >= 50)}
                      onclick={() => work(() => loadExtension(entry))}
                      >{entry.isInstalled ? 'Load' : 'Download and load'}</Button
                    >
                  {:else if !entry.isBuiltIn && !remembered.includes(entry.name)}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || remembered.length >= 50}
                      onclick={() => work(() => refresh({ extensions: [...remembered, entry.name] }))}
                      >Remember</Button
                    >
                  {/if}
                {/if}
              </div>
            {/snippet}</Window
          >
        {/key}
      {/if}
    {/if}
    {#if error}<p in:fade role="alert" class="break-words text-xs text-destructive">
        {error}
        <Button variant="ghost" size="xs" onclick={() => work(load)}>Refresh</Button>
      </p>{/if}
  </div>
  {#snippet footer()}
    {#if busy}<span class="mr-auto self-center"><Spinner /></span>{/if}
    <Button variant="ghost" onclick={close}>{kind === 'schema' ? 'Cancel' : 'Close'}</Button>
    {#if kind === 'schema'}<Button
        type="submit"
        form="schema"
        disabled={busy || profile.readonly || !name.trim() || (!!session.can.collations && !collation)}
        >{original ? 'Save' : 'Create schema'}</Button
      >
    {:else if kind === 'attach' && !profile.readonly}<Button
        disabled={busy || !file || !name.trim() || (remember && saved.length >= 50)}
        onclick={() => work(attach)}>Attach</Button
      >{/if}
  {/snippet}
</Dialog>
