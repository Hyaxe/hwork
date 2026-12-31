<script lang="ts">
  import { onMount } from 'svelte'
  import { accountPayload } from './accounts'
  import { Button, Input, Select, Spinner } from '$lib/ui'
  import type { Session } from '../sessions.svelte'
  import type {
    UserAccount,
    UserDetails,
    UserIdentity,
    UsersManagementInfo
  } from 'common/interfaces/antares'
  import { message, options, words } from './helpers'
  import Virtual from './Virtual.svelte'
  let { session, readonly }: { session: Session; readonly?: boolean } = $props()
  let info = $state.raw<UsersManagementInfo>(),
    accounts = $state.raw<UserAccount[]>([]),
    user = $state<UserDetails>(),
    original = $state.raw<UserDetails>(),
    selected = $state.raw<UserAccount>(),
    password = $state(false),
    error = $state(''),
    busy = $state(false),
    search = $state('')
  let objects = $state<Record<string, string>>({})
  const manage = $derived(!readonly && info?.canManage && (!selected || selected.editable))
  const identity = ({ name, host, plugin }: UserIdentity) => ({ name, host, plugin })
  const label = (u: UserIdentity) =>
    u.name + (u.host ? '@' + u.host : '') + (u.plugin ? ' · ' + u.plugin : '')
  async function work(job: () => Promise<void>) {
    busy = true
    error = ''
    try {
      await job()
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
  async function load() {
    info = await session.ask<UsersManagementInfo>('get-users-management-info')
    accounts = await session.ask('get-users-list')
    user = undefined
    original = undefined
    selected = undefined
  }
  onMount(() => {
    void work(load)
  })
  function edit(account?: UserAccount) {
    return work(async () => {
      if (!info) return
      selected = account
      user = undefined
      original = undefined
      password = !account && info.passwordRequired
      objects = Object.fromEntries(info.scopes.map((s) => [s.name, s.objects[0]]))
      if (account) {
        original = await session.ask<UserDetails>('get-user-details', { user: identity(account) })
        user = structuredClone(original)
      } else
        user = {
          name: '',
          ...(info.hasHost ? { host: '%' } : {}),
          attributes: Object.fromEntries(info.attributes.map((a) => [a.name, a.default ?? null])),
          roles: [],
          privileges: {},
          globalPrivileges: []
        }
    })
  }
  function save(drop = false) {
    return work(async () => {
      if (!user || !info) return
      if (drop && original) await session.ask('drop-user', { user: identity(original) })
      else
        await session.ask(original ? 'alter-user' : 'create-user', {
          original: original && accountPayload(original, info.attributes),
          user: accountPayload(user, info.attributes),
          setPassword: password
        })
      await load()
    })
  }
  function toggle(list: string[], name: string) {
    return list.includes(name) ? list.filter((n) => n !== name) : [...list, name]
  }
</script>

<div class="flex items-center gap-2 border-b p-2">
  <Input class="mr-auto max-w-60" placeholder="Find account" bind:value={search} />
  {#if busy}<Spinner />{/if}<Button
    size="sm"
    variant="outline"
    disabled={busy}
    onclick={() => work(load)}>Refresh</Button
  >
  {#if info?.canManage && !readonly}<Button size="sm" disabled={busy} onclick={() => edit()}
      >New user</Button
    >{/if}
</div>
{#if error}<p class="p-3 text-destructive">{error}</p>{/if}
{#if info}
  <div class="grid min-h-0 grow grid-cols-[minmax(180px,29%)_1fr]">
    <div class="flex min-h-0 flex-col border-r p-2">
      <Virtual
        height={2000}
        rows={accounts.filter((a) => label(a).toLowerCase().includes(search.toLowerCase()))}
      >
        {#snippet children(a)}<button
            class="h-8 w-full truncate rounded-md px-2 text-left hover:bg-accent {a === selected
              ? 'bg-selected'
              : ''}"
            disabled={busy}
            onclick={() => edit(a)}>{label(a)} {a.disabled ? '(disabled)' : ''}</button
          >{/snippet}</Virtual
      >
    </div>
    {#if user}
      <div class="overflow-auto p-4">
        <fieldset disabled={busy} class="grid gap-4">
          <div class="flex items-center justify-between">
            <h3 class="font-medium">{original ? label(original) : 'New account'}</h3>
            {#if manage && original && (original.name !== info.currentUser.name || (info.hasHost && original.host !== info.currentUser.host))}<Button
                variant="destructive"
                size="sm"
                onclick={() => save(true)}>Drop user</Button
              >{/if}
          </div>
          <label
            >Name<Input
              bind:value={user.name}
              disabled={!manage || (!!original && !info.canRename)}
            /></label
          >
          {#if info.hasHost}<label
              >Host<Input
                bind:value={user.host}
                disabled={!manage || (!!original && !info.canRename)}
              /></label
            >{/if}
          {#if !readonly && (!selected || selected.editable)}<label
              ><input
                type="checkbox"
                bind:checked={password}
                disabled={!original && info.passwordRequired}
              /> Set password in Windows when saving</label
            >{/if}
          <fieldset disabled={!manage} class="grid gap-3">
            {#each info.attributes as a}
              <label class="flex items-center justify-between gap-4"
                >{words(a.name)}
                {#if a.type === 'boolean'}<input
                    type="checkbox"
                    disabled={a.disabled || a.readonly}
                    checked={!!user.attributes[a.name]}
                    onchange={(e) => (user!.attributes[a.name] = e.currentTarget.checked)}
                  />
                {:else}<Input
                    class="max-w-64"
                    disabled={a.disabled || a.readonly}
                    type={a.type === 'number' ? 'number' : 'text'}
                    min={a.min}
                    value={String(user.attributes[a.name] ?? '')}
                    oninput={(e) =>
                      (user!.attributes[a.name] =
                        a.type === 'number' ? e.currentTarget.valueAsNumber : e.currentTarget.value)}
                  />{/if}</label
              >
            {/each}
            {#each ['globalPrivileges', 'roles'] as key}
              {const prop = $derived(key as 'globalPrivileges' | 'roles')}
              {const list = $derived(prop === 'roles' ? info.roles : info.globalPrivileges)}
              {#if list?.length}<details>
                  <summary class="cursor-pointer">{words(key)} · {user[prop].length}</summary>
                  <div class="mt-2 grid grid-cols-2 gap-2">
                    {#each list as name}<label
                        ><input
                          type="checkbox"
                          checked={user[prop].includes(name)}
                          onchange={() => (user![prop] = toggle(user![prop], name))}
                        />
                        {name}</label
                      >{/each}
                  </div>
                </details>{/if}
            {/each}
            {#each info.scopes as scope}
              {const name = $derived(scope.name)}
              {const object = $derived(objects[name])}
              {const list = $derived(user.privileges[name]?.[object] ?? [])}
              <details>
                <summary class="cursor-pointer">{words(name)} privileges</summary>
                <Select
                  class="my-2"
                  aria-label={name}
                  bind:value={objects[name]}
                  options={options(scope.objects)}
                />
                {#if object}<div class="grid grid-cols-2 gap-2">
                    {#each scope.privileges as privilege}<label
                        ><input
                          type="checkbox"
                          checked={list.includes(privilege)}
                          onchange={() =>
                            (user!.privileges[name] = {
                              ...user!.privileges[name],
                              [object]: toggle(list, privilege)
                            })}
                        />
                        {privilege}</label
                      >{/each}
                  </div>{/if}
              </details>
            {/each}
          </fieldset>
          {#if !readonly && (!selected || selected.editable)}<Button
              class="justify-self-end"
              disabled={!user.name.trim() || (!manage && !password)}
              onclick={() => save()}>{original ? 'Save changes' : 'Create user'}</Button
            >{/if}
        </fieldset>
      </div>
    {:else}<p class="m-auto text-muted-foreground">Select an account to see its privileges.</p>{/if}
  </div>{/if}
