<script lang="ts">
  import { untrack } from 'svelte'
  import { Button, Dialog, Field, Input, Select, Spinner } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import type { Profile } from './state.svelte'

  let {
    type,
    profile,
    save,
    close
  }: {
    type: Profile['type']
    profile?: Profile
    /** Returns false when the user cancelled the key picker. */
    save: (payload: Record<string, unknown>) => Promise<unknown>
    close: () => void
  } = $props()

  const start = untrack(() => profile)
  let name = $state(start?.name ?? '')
  let email = $state(start?.email ?? '')
  let kind = $state<string>(start?.kind ?? 'https')
  let host = $state(start?.host ?? 'github.com')
  let login = $state(start?.login ?? '')
  let label = $state(start?.label ?? '')
  let busy = $state(false)
  let error = $state('')

  const suggested = $derived(
    type === 'author'
      ? email.split('@')[1] || name
      : kind === 'https'
        ? login + ' on ' + host
        : 'SSH key on ' + host
  )
  const complete = $derived(
    type === 'author'
      ? name.trim() && /\S@\S/.test(email)
      : host.trim() && (kind === 'ssh' || login.trim())
  )

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (!complete || busy) return
    busy = true
    error = ''
    try {
      const payload = {
        type,
        label: (label.trim() || suggested).slice(0, 60),
        ...(start && { id: start.id })
      }
      const done = await save(
        type === 'author' ? { ...payload, name, email } : { ...payload, kind, host, login }
      )
      if (done !== false) close()
    } catch (problem) {
      error = (problem as Error).message
    } finally {
      busy = false
    }
  }
</script>

<Dialog
  title={(start ? 'Edit ' : 'Add ') + (type === 'author' ? 'commit identity' : 'sign-in account')}
  description={type === 'author'
    ? 'The name and email written into commits. It does not sign you in anywhere.'
    : 'Who Git signs in as when it fetches, pulls or pushes. It does not change the name in commits.'}
  {close}
>
  <form id="git-profile" class="flex flex-col gap-4" onsubmit={submit}>
    {#if type === 'author'}
      <Field label="Name"
        >{#snippet children(id)}<Input
            {id}
            bind:value={name}
            autocomplete="off"
            placeholder="Ada Lovelace"
          />{/snippet}</Field
      >
      <Field label="Email"
        >{#snippet children(id)}<Input
            {id}
            bind:value={email}
            type="email"
            autocomplete="off"
            placeholder="ada@example.com"
          />{/snippet}</Field
      >
    {:else}
      <div in:fade class="grid grid-cols-[130px_minmax(0,1fr)] gap-3">
        <Field label="Method"
          >{#snippet children(id)}<Select
              {id}
              bind:value={kind}
              options={[
                { value: 'https', label: 'HTTPS' },
                { value: 'ssh', label: 'SSH key' }
              ]}
            />{/snippet}</Field
        >
        <Field label="Host"
          >{#snippet children(id)}<Input
              {id}
              bind:value={host}
              class="font-mono"
              autocomplete="off"
              placeholder="github.com"
            />{/snippet}</Field
        >
      </div>
      {#if kind === 'https'}
        <Field
          label="Username"
          hint="The password or token stays in Git's credential manager. hwork never asks for it."
          >{#snippet children(id)}<Input
              {id}
              bind:value={login}
              class="font-mono"
              autocomplete="off"
              placeholder="ada"
            />{/snippet}</Field
        >
      {:else}
        <p in:fade class="text-xs text-muted-foreground">
          You choose the private key file next. If it has a passphrase, load it in ssh-agent first.
        </p>
      {/if}
    {/if}
    <Field label="Label" hint="Shown in lists."
      >{#snippet children(id)}<Input
          {id}
          bind:value={label}
          maxlength={60}
          placeholder={complete ? suggested : 'Work'}
        />{/snippet}</Field
    >
    {#if error}<p transition:fade role="alert" class="text-sm text-destructive">{error}</p>{/if}
  </form>
  {#snippet footer()}
    <Button variant="ghost" onclick={close}>Cancel</Button>
    <Button type="submit" form="git-profile" disabled={!complete || busy}
      >{#if busy}<Spinner />{/if}{start
        ? 'Save'
        : type === 'account' && kind === 'ssh'
          ? 'Choose key'
          : 'Add'}</Button
    >
  {/snippet}
</Dialog>
