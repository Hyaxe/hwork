<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { resolveCustomizations } from 'common/customizations/resolve'
  import { authFields, isEntraAuth } from 'common/libs/connectionAuth'
  import { clientOf } from './sessions.svelte'
  import { chooseFile } from './engine'
  import { parseConnection, sslDefault } from './explorer/model'
  import Check from '@lucide/svelte/icons/check'
  import Alert from '@lucide/svelte/icons/circle-alert'
  import Folder from '@lucide/svelte/icons/folder-open'
  import { call } from '$lib/api'
  import Secret from '$lib/app/Secret.svelte'
  import { Button, Dialog, Field, Input, Select, Spinner, Switch } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import EngineIcon from './EngineIcon.svelte'
  import { databases, dismissed } from './state.svelte'
  import { engines, type Engine, type Environment, type Profile } from './types'

  let { profile, duplicate = false }: { profile?: Profile; duplicate?: boolean } = $props()
  const copying = untrack(() => duplicate)
  const source = untrack(() => profile)
  const editing = untrack(() => !!profile && !duplicate)
  const order: Engine[] = Object.keys(engines) as Engine[]
  const environments: { value: Environment; label: string }[] = [
    { value: 'none', label: 'Not set' },
    { value: 'dev', label: 'Dev' },
    { value: 'staging', label: 'Staging' },
    { value: 'production', label: 'Production' }
  ]

  const engine = source?.engine ?? 'postgres'
  let form = $state({
    engine,
    name: source ? (copying ? source.name + ' copy' : source.name) : '',
    host: source?.host ?? 'localhost',
    port: source?.port ?? engines[engine].port,
    database: source?.database ?? engines[engine].database,
    user: source?.user ?? engines[engine].user,
    file: copying && source?.scratch ? '' : (source?.file ?? ''),
    scratch: copying && !!source?.scratch,
    readonly: source?.readonly ?? false,
    singleConnection: source?.singleConnection ?? false,
    tableSize: source?.tableSize ?? false,
    schema: source?.schema ?? '',
    authType: source?.authType || 'sql',
    domain: source?.domain ?? '',
    tenantId: source?.tenantId ?? '',
    connString: source?.connString ?? false,
    untrusted: source?.untrusted ?? false,
    ca: source?.ca ?? '',
    cert: source?.cert ?? '',
    key: source?.key ?? '',
    ciphers: source?.ciphers ?? '',
    serverId: source?.serverId ?? '',
    environment: source?.environment ?? 'none',
    folder: source?.folder ?? '',
    history: source?.history ?? true,
    agentRead: source?.agentRead ?? false
  })
  /** Goes to the runtime with the form and never comes back. */
  let secret = $state('')
  let remember = $state(true)
  let servers = $state<{ id: string; name: string }[]>([])
  let busy = $state<'test' | 'save' | ''>('')
  let test = $state<{ ok: boolean; text: string } | null>(null)
  let note = $state('')
  let tried = $state(false)

  let more = $state(false)
  let override = $state<boolean | undefined>(editing && source ? (source.ssl ?? true) : undefined)
  const can = $derived(
    (editing && source ? databases.session(source.id)?.can : undefined) ??
      resolveCustomizations(clientOf(form.engine))
  )
  const file = $derived(can.fileConnection)
  // The chat runner has its own capabilities. See runnable() in electron/databases/index.cjs.
  const agentSupported = $derived(
    !form.connString &&
      form.authType === 'sql' &&
      !['duckdb', 'firebird'].includes(can.sqlDialect ?? '')
  )
  const network = $derived(!file && !form.connString)
  const auth = $derived(authFields(form.authType))
  const signsIn = $derived(!file && (form.connString || auth.password))
  const ssl = $derived(isEntraAuth(form.authType) || (override ?? sslDefault(form.host)))
  const authLabels: Record<string, string> = {
    sql: 'SQL Server',
    ntlm: 'Windows (NTLM)',
    'entra-default': 'Microsoft Entra default',
    'entra-service-principal': 'Microsoft Entra service principal'
  }
  const certificates = [
    { key: 'ca', label: 'Certificate authority' },
    { key: 'cert', label: 'Client certificate' },
    { key: 'key', label: 'Private key' }
  ] as const
  async function certificate(key: 'ca' | 'cert' | 'key', title: string) {
    try {
      const path = await chooseFile({ title })
      if (path) {
        form[key] = path
        dirty()
      }
    } catch (error) {
      if (!dismissed(error)) test = { ok: false, text: (error as Error).message }
    }
  }
  const base = (path: string) =>
    path
      .split(/[/\\]/)
      .pop()
      ?.replace(/\.(sqlite3?|db3?|duckdb)$/i, '') ?? ''
  const suggested = $derived(
    file
      ? form.scratch
        ? 'Scratch'
        : base(form.file)
      : form.connString
        ? engines[form.engine].label
        : form.database || form.host
  )
  const title = $derived(form.name.trim() || suggested)
  const problems = $derived({
    file:
      file && !editing && !form.scratch && !form.file
        ? 'Choose a file or start with an empty database.'
        : '',
    host: network && !/^[\w.:-]+$/.test(form.host.trim()) ? 'Enter a hostname or IP address.' : '',
    port:
      network &&
      !(Number.isInteger(Number(form.port)) && Number(form.port) > 0 && Number(form.port) < 65536)
        ? 'Use 1 to 65535.'
        : '',
    database: network && can.database && !form.database.trim() ? 'Enter the database name.' : '',
    user: network && auth.user && !form.user.trim() ? 'Enter a username.' : '',
    secret:
      !file && form.connString && !source?.connString && !secret ? 'Enter the connection string.' : ''
  })
  const valid = $derived(Object.values(problems).every((p) => !p))
  const folders = $derived([...new Set(databases.profiles.map((p) => p.folder).filter(Boolean))].sort())

  onMount(() => {
    call<{ id: string; name: string; protocol: string }[]>('servers', 'list').then(
      (list) =>
        (servers = list.filter((s) => s.protocol === 'ssh').map((s) => ({ id: s.id, name: s.name }))),
      () => {}
    )
  })

  function choose(next: Engine) {
    if (next === form.engine) return
    const before = engines[form.engine]
    const after = engines[next]
    if (Number(form.port) === before.port || !form.port) form.port = after.port
    if (form.user === before.user) form.user = after.user
    if (form.database === before.database) form.database = after.database
    form.engine = next
    form.authType = 'sql'
    form.connString = false
    form.file = ''
    form.scratch = false
    form.serverId = ''
    form.schema = ''
    form.ca = form.cert = form.key = form.ciphers = ''
    form.untrusted = false
    secret = ''
    override = undefined
    note = ''
    test = null
    tried = false
  }
  async function pick(create = false) {
    try {
      const path = await call<string | null>('databases', create ? 'create' : 'pick', {
        engine: form.engine
      })
      if (!path) return
      form.file = path
      form.scratch = false
      test = null
    } catch (error) {
      if (!dismissed(error)) test = { ok: false, text: (error as Error).message }
    }
  }
  /** Fills the form from a pasted connection URL, with its password when it has one. */
  function paste(event: ClipboardEvent) {
    const value = event.clipboardData?.getData('text').trim() ?? ''
    if (!value.includes('://')) return
    event.preventDefault()
    try {
      const fields = parseConnection(value)
      if (editing && fields.engine !== form.engine) throw Error('Use the same engine.')
      choose(fields.engine)
      form.host = fields.host
      form.port = fields.port || engines[form.engine].port
      form.user = fields.user || engines[form.engine].user
      form.database = fields.database || engines[form.engine].database
      secret = decodeURIComponent(new URL(value).password)
      note = 'Filled in from the URL.'
      dirty()
    } catch (error) {
      test = { ok: false, text: (error as Error).message }
    }
  }

  function payload() {
    const shared = {
      name: title,
      environment: form.environment,
      folder: form.folder.trim(),
      history: form.history,
      readonly: !!can.readOnlyMode && form.readonly,
      singleConnection: !!can.singleConnectionMode && form.singleConnection,
      agentRead: agentSupported && form.agentRead
    }
    if (file)
      return {
        ...shared,
        ...(form.scratch ? { scratch: true } : { file: form.file }),
        ...(copying && source?.engine === form.engine
          ? { attached: source.attached, extensions: source.extensions }
          : {})
      }
    return {
      ...shared,
      ssl: !!can.sslConnection && ssl,
      ...(can.sslConnection && ssl
        ? {
            ca: form.ca,
            cert: form.cert,
            key: form.key,
            ciphers: form.ciphers,
            untrusted: form.untrusted
          }
        : {}),
      connString: form.connString,
      authType: can.authTypes?.length ? form.authType : '',
      tenantId: auth.tenantId ? form.tenantId.trim() : '',
      domain: auth.domain ? form.domain.trim() : '',
      tableSize: !!can.showTableSizeOption && form.tableSize,
      schema: can.connectionSchema ? form.schema.trim() : '',
      host: form.host.trim(),
      port: Number(form.port),
      database: form.database.trim(),
      user: form.user.trim(),
      serverId: form.serverId || null
    }
  }
  /** An empty password means the saved one while a form starts from another connection. */
  function credential() {
    if (!signsIn || (source && !secret)) return source ? { source: source.id } : {}
    return { credential: { secret, remember } }
  }
  async function store() {
    const target = editing ? source : null
    if (target)
      return call<Profile>('databases', 'edit', { id: target.id, ...payload(), ...credential() })
    return call<Profile>('databases', 'add', { engine: form.engine, ...payload(), ...credential() })
  }
  async function run(kind: 'test' | 'save') {
    tried = true
    if (!valid || busy) return
    busy = kind
    test = null
    try {
      if (kind === 'test') {
        const start = Date.now()
        await call('databases', 'test', { engine: form.engine, ...payload(), ...credential() })
        test = { ok: true, text: 'Connected in ' + (Date.now() - start) + ' ms' }
        return
      }
      const stored = await store()
      await databases.refresh()
      databases.dialog = null
      if (!editing) void databases.openConnection(stored.id)
      else if (databases.expanded[stored.id] && databases.profile(stored.id)?.unlocked)
        await databases.session(stored.id)?.connect()
    } catch (error) {
      if (!dismissed(error) && !/unlock cancelled/i.test((error as Error).message))
        test = { ok: false, text: (error as Error).message }
    } finally {
      busy = ''
    }
  }
  const dirty = () => (test = null)
</script>

{#snippet password(label: string)}
  <div class="grid grid-cols-2 gap-x-3 gap-y-1.5">
    <Field
      {label}
      error={tried ? problems.secret : ''}
      hint={source ? 'Leave empty to keep the saved one.' : undefined}
    >
      {#snippet children(id)}<Secret
          {id}
          bind:value={secret}
          aria-invalid={tried && !!problems.secret}
        />{/snippet}
    </Field>
    <label class="mt-[22px] flex h-8 items-center gap-2.5 text-sm text-secondary-foreground"
      ><Switch bind:checked={remember} disabled={!!source && !secret} />Remember on this computer</label
    >
  </div>
{/snippet}

<Dialog
  title={editing ? 'Edit ' + source?.name : duplicate ? 'Duplicate ' + source?.name : 'New connection'}
  close={() => (databases.dialog = null)}
  class="w-[min(632px,calc(100vw-32px))]"
>
  <form
    id="connection"
    class="flex flex-col gap-4 pt-1"
    oninput={dirty}
    onchange={dirty}
    onsubmit={(e) => {
      e.preventDefault()
      void run('save')
    }}
  >
    <div role="radiogroup" aria-label="Engine" class="grid grid-cols-7 gap-1 rounded-lg bg-muted p-1">
      {#each order as item (item)}
        <button
          animate:flip
          transition:slide
          type="button"
          role="radio"
          aria-checked={form.engine === item}
          disabled={editing && form.engine !== item}
          class={[
            'flex h-14 flex-col items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-40',
            form.engine === item
              ? 'bg-selected text-foreground'
              : 'text-muted-foreground enabled:hover:text-foreground'
          ]}
          onclick={() => choose(item)}
          ><EngineIcon engine={item} class="size-[18px]" />{engines[item].label}</button
        >
      {/each}
    </div>

    {#if file}
      <Field label="Database file" error={tried ? problems.file : ''}>
        {#snippet children(id)}
          <div class="flex gap-2">
            <Input
              {id}
              readonly
              value={form.scratch ? 'New empty database, kept by hwork' : form.file}
              placeholder="Choose a database file"
              class={form.scratch ? '' : 'font-mono font-[350] text-xs'}
              aria-invalid={tried && !!problems.file}
            />
            {#if !editing}
              <Button variant="secondary" onclick={() => pick()}><Folder />Browse</Button>
              {#if can.newDatabaseFile?.length}<Button variant="secondary" onclick={() => pick(true)}
                  >Create file</Button
                >{/if}
              <Button
                variant="ghost"
                aria-pressed={form.scratch}
                onclick={() => {
                  form.scratch = !form.scratch
                  dirty()
                }}>Start empty</Button
              >
            {/if}
          </div>
        {/snippet}
      </Field>
    {:else if form.connString}
      <div in:fade>{@render password('Connection string')}</div>
    {:else}
      <div in:fade class="grid grid-cols-[1fr_96px] gap-3">
        <Field label="Host" error={tried ? problems.host : ''} hint={note || undefined}>
          {#snippet children(id)}<Input
              {id}
              data-autofocus
              bind:value={form.host}
              autocomplete="off"
              spellcheck={false}
              placeholder="Hostname or a connection URL"
              onpaste={paste}
              onfocus={(e) => e.currentTarget.select()}
              aria-invalid={tried && !!problems.host}
            />{/snippet}
        </Field>
        <Field label="Port" error={tried ? problems.port : ''}>
          {#snippet children(id)}<Input
              {id}
              bind:value={form.port}
              inputmode="numeric"
              class="tabular"
              aria-invalid={tried && !!problems.port}
            />{/snippet}
        </Field>
      </div>
      <div in:fade class="grid grid-cols-2 gap-3">
        <Field label="Database" error={tried ? problems.database : ''}>
          {#snippet children(id)}<Input
              {id}
              bind:value={form.database}
              autocomplete="off"
              spellcheck={false}
              aria-invalid={tried && !!problems.database}
            />{/snippet}
        </Field>
        {#if auth.user}<Field
            label={auth.tenantId ? 'Client ID' : 'Username'}
            error={tried ? problems.user : ''}
          >
            {#snippet children(id)}<Input
                {id}
                bind:value={form.user}
                autocomplete="off"
                spellcheck={false}
                aria-invalid={tried && !!problems.user}
              />{/snippet}
          </Field>{/if}
      </div>
      {#if auth.password}<div in:fade>
          {@render password(auth.tenantId ? 'Client secret' : 'Password')}
        </div>{/if}
      {#if can.sshConnection && servers.length}
        <Field
          label="Connect through"
          hint={form.serverId ? 'Host and port are resolved from that server.' : undefined}
        >
          {#snippet children(id)}<Select
              {id}
              class="w-full"
              bind:value={form.serverId}
              onChange={dirty}
              options={[
                { value: '', label: 'Directly' },
                ...servers.map((s) => ({ value: s.id, label: 'SSH tunnel on ' + s.name }))
              ]}
            />{/snippet}
        </Field>
      {/if}
    {/if}

    <div class="grid grid-cols-2 gap-3">
      <Field label="Name">
        {#snippet children(id)}<Input
            {id}
            bind:value={form.name}
            maxlength={100}
            placeholder={suggested || 'Reporting'}
            autocomplete="off"
          />{/snippet}
      </Field>
      <Field label="Folder">
        {#snippet children(id)}<Input
            {id}
            bind:value={form.folder}
            maxlength={100}
            list="{id}-folders"
            placeholder="None"
            autocomplete="off"
          />
          <datalist id="{id}-folders"
            >{#each folders as folder (folder)}<option value={folder}></option>{/each}</datalist
          >{/snippet}
      </Field>
    </div>
    <Button variant="secondary" aria-expanded={more} onclick={() => (more = !more)}
      >{more ? 'Fewer options' : 'More options'}</Button
    >
    {#if more}
      <div transition:slide class="flex flex-col gap-3 text-sm">
        {#if can.connectionString}
          <label class="flex items-center justify-between"
            >Use a PostgreSQL connection string<Switch
              bind:checked={form.connString}
              onCheckedChange={() => (secret = '')}
            /></label
          >
        {/if}
        {#if can.authTypes?.length}
          <Field label="Sign-in method"
            >{#snippet children(id)}<Select
                {id}
                class="w-full"
                bind:value={form.authType}
                options={(can.authTypes ?? []).map((value) => ({ value, label: authLabels[value] }))}
                onChange={() => {
                  dirty()
                  if (!auth.user || auth.tenantId) form.user = ''
                }}
              />{/snippet}</Field
          >
          {#if auth.domain}<Field label="Domain"
              >{#snippet children(id)}<Input {id} bind:value={form.domain} />{/snippet}</Field
            >{/if}
          {#if auth.tenantId}<Field label="Tenant ID"
              >{#snippet children(id)}<Input {id} bind:value={form.tenantId} />{/snippet}</Field
            >{/if}
        {/if}
        {#if can.sslConnection && network}
          <label class="flex items-center justify-between"
            >SSL<Switch
              checked={ssl}
              disabled={isEntraAuth(form.authType)}
              onCheckedChange={(value) => {
                override = value
                dirty()
              }}
            /></label
          >
          {#if ssl}
            <div transition:slide class="flex flex-col gap-3">
              {#each certificates as field (field.key)}
                <Field label={field.label}
                  >{#snippet children(id)}
                    <div class="flex gap-2">
                      <Input
                        {id}
                        readonly
                        value={form[field.key]}
                        placeholder="None"
                        class="font-mono text-xs"
                      />
                      <Button variant="secondary" onclick={() => certificate(field.key, field.label)}
                        >Browse</Button
                      >
                      {#if form[field.key]}<Button
                          variant="ghost"
                          onclick={() => {
                            form[field.key] = ''
                            dirty()
                          }}>Clear</Button
                        >{/if}
                    </div>
                  {/snippet}</Field
                >
              {/each}
              <Field label="Ciphers"
                >{#snippet children(id)}<Input
                    {id}
                    bind:value={form.ciphers}
                    placeholder="Engine default"
                    maxlength={1000}
                  />{/snippet}</Field
              >
              <label class="flex items-center justify-between"
                >Allow untrusted certificates<Switch bind:checked={form.untrusted} /></label
              >
            </div>
          {/if}
        {/if}
        {#if can.connectionSchema}<Field label="Schema"
            >{#snippet children(id)}<Input {id} bind:value={form.schema} />{/snippet}</Field
          >{/if}
        {#if can.readOnlyMode}<label class="flex items-center justify-between"
            >Read-only<Switch bind:checked={form.readonly} /></label
          >{/if}
        {#if can.singleConnectionMode}<label class="flex items-center justify-between"
            >Single connection<Switch bind:checked={form.singleConnection} /></label
          >{/if}
        {#if can.showTableSizeOption}<label class="flex items-center justify-between"
            >Show table sizes<Switch bind:checked={form.tableSize} /></label
          >{/if}
        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-medium text-secondary-foreground" id="environment-label"
            >Environment</span
          >
          <div
            role="radiogroup"
            aria-labelledby="environment-label"
            class="grid grid-cols-4 gap-1 rounded-md bg-muted p-0.5"
          >
            {#each environments as item (item.value)}
              <button
                animate:flip
                transition:slide
                type="button"
                role="radio"
                aria-checked={form.environment === item.value}
                class={[
                  'h-7 rounded-[5px] text-xs font-medium transition-colors',
                  form.environment === item.value
                    ? item.value === 'production'
                      ? 'bg-waiting/18 text-waiting'
                      : 'bg-selected text-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                ]}
                onclick={() => (form.environment = item.value)}>{item.label}</button
              >
            {/each}
          </div>
          {#if form.environment === 'production'}<p
              transition:fade
              class="text-xs text-muted-foreground"
            >
              Confirm each write or batch once.
            </p>{/if}
        </div>
        <div class="flex flex-col gap-3 border-t pt-4 text-sm">
          <label class="flex items-center justify-between gap-4"
            ><span
              >Keep a history of queries<span class="block text-xs text-muted-foreground"
                >Stored as plain text on this computer.</span
              ></span
            ><Switch bind:checked={form.history} /></label
          >
          {#if agentSupported}<label class="flex items-center justify-between gap-4"
              ><span
                >Let agents ask for read access<span class="block text-xs text-muted-foreground"
                  >Each thread still needs your permission.</span
                ></span
              ><Switch bind:checked={form.agentRead} /></label
            >{/if}
        </div>
      </div>{/if}
  </form>
  {#snippet footer()}
    <div class="mr-auto flex min-w-0 items-center gap-2 text-xs" role="status">
      <Button
        variant="secondary"
        disabled={!!busy || (file && form.scratch)}
        onclick={() => run('test')}
        >{#if busy === 'test'}<Spinner />Testing{:else}Test{/if}</Button
      >
      {#if test}<span
          in:fade
          class={['flex min-w-0 items-start gap-1.5', test.ok ? 'text-positive' : 'text-destructive']}
          title={test.text}
          >{#if test.ok}<Check class="size-3.5" />{:else}<Alert class="mt-px size-3.5" />{/if}<span
            class="line-clamp-2">{test.text}</span
          ></span
        >{/if}
    </div>
    <Button variant="ghost" onclick={() => (databases.dialog = null)}>Cancel</Button>
    <Button type="submit" form="connection" disabled={!!busy}
      >{#if busy === 'save'}<Spinner class="text-current" />{/if}{editing ? 'Save' : 'Connect'}</Button
    >
  {/snippet}
</Dialog>
