<script lang="ts">
  import { untrack } from 'svelte'
  import Check from '@lucide/svelte/icons/check'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import X from '@lucide/svelte/icons/x'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import Secret from '$lib/app/Secret.svelte'
  import { Button, Dialog, DropdownMenu, Field, Input, Select, Spinner, Switch } from '$lib/ui'
  import { fade, flip, pop } from '$lib/ui/motion'
  import { parseCommand } from './address'
  import { explain } from './problems'
  import { encryption, portOf, protocols, hasShell } from './protocols'
  import { servers } from './state.svelte'
  import type { Draft, Problem, Protocol, Security, Server } from './types'

  let { initial }: { initial: Draft } = $props()
  let draft = $state<Draft>(untrack(() => $state.snapshot(initial)))
  let port = $state(untrack(() => String(initial.port)))
  /** Goes to the runtime with the form and never comes back. */
  let secret = $state('')
  let remember = $state(true)
  let command = $state('')
  let note = $state('')
  let tag = $state('')
  let busy = $state<'test' | 'save' | ''>('')
  let result = $state<'passed' | Problem | null>(null)
  let error = $state('')
  /** The form as it was when the last test started. */
  let tested = ''

  const existing = $derived(draft.id ? servers.find(draft.id) : undefined)
  const jumps = $derived([
    { value: '', label: 'None, connect directly' },
    ...servers.visible
      .filter((s) => s.id !== draft.id && s.protocol === 'ssh')
      .map((s) => ({ value: s.id, label: s.name }))
  ])
  const kinds = Object.entries(protocols).map(([value, { label }]) => ({ value, label }))
  const ciphers = Object.entries(encryption).map(([value, label]) => ({ value, label }))
  const ssh = $derived(draft.protocol === 'ssh' || draft.protocol === 'sftp')
  /** Moves a port nobody changed along with the protocol. */
  function adapt(change: () => void) {
    const usual = Number(port) === portOf(draft.protocol, draft.security)
    change()
    if (usual) port = String(portOf(draft.protocol, draft.security))
  }
  function choose(protocol: Protocol) {
    adapt(() => {
      draft.protocol = protocol
      draft.security = protocol === 'ftp' ? 'explicit' : null
      if (!ssh) draft.auth = 'password'
      if (protocol === 'ftp') draft.jumpId = null
    })
  }
  const methods = [
    { value: 'agent', label: 'SSH agent' },
    { value: 'key', label: 'Private key' },
    { value: 'password', label: 'Password' }
  ]
  const hints = {
    agent: 'Uses keys loaded in the Windows agent.',
    key: 'Only the file path is saved.',
    password: ''
  }
  const environments = [
    { value: 'none', label: 'Not set' },
    { value: 'production', label: 'Production' },
    { value: 'staging', label: 'Staging' },
    { value: 'dev', label: 'Development' }
  ]
  const form = $derived(JSON.stringify({ ...draft, port, secret }))
  $effect(() => {
    if (result && form !== tested) result = null
  })

  function fill() {
    note = ''
    if (!command.trim()) return
    const found = parseCommand(command)
    if (!found)
      return void (note =
        'Paste a command such as ssh deploy@example.com -p 2222, or an address such as ftp://web@example.com.')
    choose(found.protocol ?? 'ssh')
    if (found.security) draft.security = found.security
    if (found.host) {
      draft.host = found.host
      if (!draft.name) draft.name = found.host
    }
    if (found.username) draft.username = found.username
    port = String(found.port ?? portOf(draft.protocol, draft.security))
    if (found.auth) draft.auth = found.auth
    if (found.keyPath) draft.keyPath = found.keyPath
    if (found.jump) {
      const name = found.jump.replace(/^.*@/, '').replace(/:\d+$/, '').toLowerCase()
      const jump = servers.visible.find(
        (s) => s.name.toLowerCase() === name || s.host.toLowerCase() === name
      )
      if (jump) draft.jumpId = jump.id
      else note = `Add ${found.jump} as a server first to use it as the jump host.`
    }
    if (!note && !found.username) note = 'Filled in. The command has no username, so add one.'
    else if (!note) note = 'Filled in.'
  }
  function addTag() {
    for (const value of tag
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean))
      if (!draft.tags.includes(value)) draft.tags.push(value)
    tag = ''
  }
  function payload() {
    addTag()
    return {
      ...$state.snapshot(draft),
      port: Number(port),
      name: draft.name.trim() || draft.host.trim()
    }
  }
  /** Without one, the saved password is used or hwork asks when it connects. */
  const credential = () =>
    secret && draft.auth !== 'agent' ? { credential: { secret, remember } } : {}
  async function chooseKey() {
    try {
      const file = await call<string | null>('servers', 'pickKey')
      if (file) draft.keyPath = file
    } catch (reason) {
      app.error(reason)
    }
  }
  async function test() {
    if (busy) return
    busy = 'test'
    error = ''
    result = null
    const profile = payload()
    tested = form
    try {
      await call('servers', 'test', { profile, ...credential() })
      result = 'passed'
    } catch (reason) {
      result = explain(reason, profile)
    } finally {
      busy = ''
    }
  }
  async function save(connect: boolean) {
    if (busy) return
    busy = 'save'
    error = ''
    const data = payload()
    try {
      const row = await call<Server>('servers', 'save', { ...data, ...credential() })
      await servers.refresh()
      servers.dialog = null
      if (connect) void servers.openServer(row.id)
      else servers.pick(row.id)
    } catch (reason) {
      error = (reason as Error).message
      busy = ''
    }
  }
  function close() {
    servers.dialog = null
  }
</script>

<Dialog
  title={draft.id ? 'Edit server' : 'New server'}
  description={existing?.connected
    ? 'Changing the address, jump host or sign-in details closes the connection.'
    : undefined}
  {close}
  class="w-[min(560px,calc(100vw-32px))]"
>
  <form
    id="server-form"
    class="grid grid-cols-6 gap-x-3 gap-y-4"
    onsubmit={(event) => {
      event.preventDefault()
      void save(!draft.id)
    }}
  >
    {#if !draft.id}
      <Field label="Paste an SSH command or an address" hint={note || undefined} class="col-span-6"
        >{#snippet children(id)}<Input
            {id}
            class="font-mono text-xs"
            placeholder="ssh deploy@example.com -p 2222"
            spellcheck="false"
            autocomplete="off"
            bind:value={command}
            oninput={fill}
          />{/snippet}</Field
      >
      <div transition:fade class="col-span-6 h-px bg-border"></div>
    {/if}
    <Field label="Type" class="col-span-3"
      >{#snippet children(id)}<Select
          {id}
          options={kinds}
          value={draft.protocol}
          onChange={(value) => choose(value as Protocol)}
          class="w-full"
        />{/snippet}</Field
    >
    <Field label="Name" class="col-span-3"
      >{#snippet children(id)}<Input
          {id}
          maxlength={80}
          placeholder={draft.host || 'Production API'}
          autocomplete="off"
          bind:value={draft.name}
        />{/snippet}</Field
    >
    <Field label="Host" class="col-span-3"
      >{#snippet children(id)}<Input
          {id}
          class="font-mono text-xs"
          required
          maxlength={253}
          placeholder="example.com"
          spellcheck="false"
          autocomplete="off"
          bind:value={draft.host}
        />{/snippet}</Field
    >
    <Field label="Port" class="col-span-1"
      >{#snippet children(id)}<Input
          {id}
          class="font-mono text-xs"
          required
          inputmode="numeric"
          pattern="[0-9]+"
          title="A number from 1 to 65535"
          bind:value={port}
        />{/snippet}</Field
    >
    <Field
      label="Username"
      hint={draft.protocol === 'rdp' ? 'DOMAIN\\user also works.' : undefined}
      class="col-span-2"
      >{#snippet children(id)}<Input
          {id}
          class="font-mono text-xs"
          required
          maxlength={128}
          spellcheck="false"
          autocomplete="off"
          bind:value={draft.username}
        />{/snippet}</Field
    >
    {#if ssh}
      <Field label="Sign in with" hint={hints[draft.auth] || undefined} class="col-span-3"
        >{#snippet children(id)}<Select
            {id}
            options={methods}
            bind:value={draft.auth}
            onChange={() => (secret = '')}
            class="w-full"
          />{/snippet}</Field
      >
    {/if}
    {#if draft.protocol === 'ftp'}
      <Field
        label="Encryption"
        hint={draft.security === 'none'
          ? 'Anyone on the way can read the password and the files.'
          : undefined}
        class="col-span-6"
        >{#snippet children(id)}<Select
            {id}
            options={ciphers}
            value={draft.security ?? 'explicit'}
            onChange={(value) => adapt(() => (draft.security = value as Security))}
            class="w-full"
          />{/snippet}</Field
      >
    {:else}
      <Field label="Jump host" class={ssh ? 'col-span-3' : 'col-span-6'}
        >{#snippet children(id)}<Select
            {id}
            options={jumps}
            value={draft.jumpId ?? ''}
            onChange={(value) => (draft.jumpId = (value as string) || null)}
            class="w-full"
          />{/snippet}</Field
      >
    {/if}
    {#if draft.auth === 'key'}
      <Field label="Private key file" class="col-span-6">
        {#snippet children(id)}
          <div class="flex items-center gap-2">
            <Input
              {id}
              value={draft.keyPath ?? ''}
              oninput={(event) => (draft.keyPath = event.currentTarget.value)}
              placeholder="Ask when connecting"
              autocomplete="off"
              spellcheck="false"
            />
            <Button type="button" variant="outline" onclick={chooseKey}>Browse</Button>
          </div>
        {/snippet}
      </Field>
    {/if}
    {#if draft.auth !== 'agent'}
      <Field
        label={draft.auth === 'key' ? 'Key passphrase' : 'Password'}
        hint={draft.id
          ? 'Leave empty to keep the saved one.'
          : draft.auth === 'key'
            ? 'Only for an encrypted key.'
            : 'Leave empty to be asked when connecting.'}
        class="col-span-3"
      >
        {#snippet children(id)}<Secret {id} bind:value={secret} />{/snippet}
      </Field>
      <label
        class="col-span-3 mt-[22px] flex h-8 items-center gap-2.5 text-sm text-secondary-foreground"
        ><Switch bind:checked={remember} disabled={!secret} />Remember on this computer</label
      >
    {/if}
    <Field label="Environment" class="col-span-3"
      >{#snippet children(id)}<Select
          {id}
          options={environments}
          bind:value={draft.environment}
          class="w-full"
        />{/snippet}</Field
    >
    <Field label="Folder" class="col-span-3"
      >{#snippet children(id)}
        <div class="relative">
          <Input
            {id}
            maxlength={100}
            placeholder="None"
            autocomplete="off"
            bind:value={draft.folder}
            class="pr-8"
          />
          {#if servers.folders.length}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}<Button
                    {...props}
                    variant="ghost"
                    size="icon-xs"
                    class="absolute top-1 right-1"
                    aria-label="Existing folders"><Chevron /></Button
                  >{/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end">
                {#each servers.folders as folder (folder)}
                  <DropdownMenu.Item onSelect={() => (draft.folder = folder)}
                    >{folder}</DropdownMenu.Item
                  >
                {/each}
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {/if}
        </div>
      {/snippet}</Field
    >
    <Field label="Tags" class="col-span-6"
      >{#snippet children(id)}
        <div
          class="flex min-h-8 flex-wrap items-center gap-1 rounded-md bg-muted px-1 py-1 shadow-[inset_0_0_0_1px_var(--input)] focus-within:shadow-[inset_0_0_0_1px_var(--ring)]"
        >
          {#each draft.tags as value (value)}
            <span
              animate:flip
              transition:pop
              class="flex h-6 items-center gap-0.5 rounded-sm bg-accent pr-0.5 pl-2 text-xs"
              >{value}<button
                type="button"
                class="grid size-5 place-items-center text-muted-foreground hover:text-foreground"
                aria-label="Remove tag {value}"
                onclick={() => (draft.tags = draft.tags.filter((t) => t !== value))}
                ><X class="size-3" /></button
              ></span
            >
          {/each}
          <input
            {id}
            class="h-6 min-w-24 grow bg-transparent px-1.5 text-sm outline-none placeholder:text-faint"
            placeholder={draft.tags.length ? '' : 'web, eu-west'}
            maxlength={80}
            autocomplete="off"
            bind:value={tag}
            onblur={addTag}
            onkeydown={(event) => {
              if ((event.key === 'Enter' && tag.trim()) || event.key === ',') {
                event.preventDefault()
                addTag()
              } else if (event.key === 'Backspace' && !tag) draft.tags.pop()
            }}
          />
        </div>
      {/snippet}</Field
    >
    {#if busy === 'test'}
      <p in:fade class="col-span-6 flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Spinner />{draft.protocol === 'rdp' ? 'Looking for it.' : 'Signing in.'} Answer any question that
        appears.
      </p>
    {:else if result === 'passed'}
      <p in:fade class="col-span-6 flex items-center gap-2 text-sm text-positive" role="status">
        <Check class="size-4" />{draft.protocol === 'rdp'
          ? 'Remote Desktop answers. The password is checked when you connect.'
          : 'Signed in successfully'}
      </p>
    {:else if result}
      <div in:fade class="col-span-6 text-sm" role="alert">
        <p class="text-destructive">{result.title}</p>
        <p class="mt-0.5 text-muted-foreground">{result.text}</p>
        {#if result.fix === 'trust' && existing && existing.host === draft.host && existing.port === Number(port) && existing.jumpId === draft.jumpId && existing.auth === draft.auth && existing.username === draft.username && existing.keyPath === draft.keyPath}
          <Button
            type="button"
            variant="outline"
            onclick={async () => {
              if (draft.id && (await servers.trust(draft.id))) await test()
            }}>Review new {hasShell(draft) || draft.protocol === 'sftp' ? 'key' : 'certificate'}</Button
          >
        {/if}
      </div>
    {/if}
    {#if error}<p transition:fade class="col-span-6 text-sm text-destructive" role="alert">
        {error}
      </p>{/if}
  </form>
  {#snippet footer()}
    <Button
      variant="outline"
      class="mr-auto"
      disabled={!!busy || !draft.host || !draft.username}
      onclick={() => void test()}>Test connection</Button
    >
    <Button variant="ghost" onclick={close}>Cancel</Button>
    {#if !draft.id}
      <Button
        variant="secondary"
        disabled={!!busy || !draft.host || !draft.username}
        onclick={() => void save(false)}>Save</Button
      >
      <Button type="submit" form="server-form" disabled={!!busy}>Save and connect</Button>
    {:else}
      <Button type="submit" form="server-form" disabled={!!busy}>Save</Button>
    {/if}
  {/snippet}
</Dialog>
