<script lang="ts">
  import Open from '@lucide/svelte/icons/arrow-up-right'
  import Properties from '@lucide/svelte/icons/table-properties'
  import Pencil from '@lucide/svelte/icons/pencil'
  import StarOff from '@lucide/svelte/icons/star-off'
  import Play from '@lucide/svelte/icons/play'
  import Code from '@lucide/svelte/icons/square-terminal'
  import Insert from '@lucide/svelte/icons/text-cursor-input'
  import Copy from '@lucide/svelte/icons/copy'
  import Message from '@lucide/svelte/icons/message-square-plus'
  import FileCode from '@lucide/svelte/icons/file-code'
  import Download from '@lucide/svelte/icons/download'
  import FilesIcon from '@lucide/svelte/icons/files'
  import Upload from '@lucide/svelte/icons/upload'
  import Dices from '@lucide/svelte/icons/dices'
  import CopyPlus from '@lucide/svelte/icons/copy-plus'
  import Eraser from '@lucide/svelte/icons/eraser'
  import Power from '@lucide/svelte/icons/power'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Table from '@lucide/svelte/icons/table-2'
  import Eye from '@lucide/svelte/icons/eye'
  import Star from '@lucide/svelte/icons/star'
  import Braces from '@lucide/svelte/icons/braces'
  import { sessions } from './sessions.svelte'
  import { columnsOf } from './explorer/columns'
  import { compact } from '$lib/app/format'
  import { Button, ContextMenu, Spinner } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import type { TableForeign } from 'common/interfaces/antares'
  import TreeRow from './TreeRow.svelte'
  import KeyIcon from './KeyIcon.svelte'
  import Window from './explorer/Window.svelte'
  import Routine from './explorer/Routine.svelte'
  import { attempt, change, newQuery } from './explorer/actions'
  import { drop, favoriteKey, size, type Item, type Schema } from './explorer/model'
  import { databases, objectNames, type ObjectType } from './state.svelte'
  import { engines, type Profile } from './types'
  let {
    profile,
    row,
    item,
    type,
    depth,
    favorite,
    star
  }: {
    profile: Profile
    row: Schema
    item: Item
    type: ObjectType
    depth: number
    favorite: boolean
    star: (key: string) => void
  } = $props()
  const connection = $derived(profile.id)
  const session = $derived(sessions.get(connection, profile.engine))
  const can = $derived(session.can)
  const schema = $derived(row.name)
  const table = $derived(item.name)
  const key = $derived(JSON.stringify([connection, schema, type, table]))
  const relation = $derived(['table', 'view', 'materializedView'].includes(type))
  const open = $derived(relation && !!databases.expanded[key])
  const tab = $derived(databases.tab)
  const current = $derived(
    tab?.connection === connection &&
      ((tab.kind === 'table' && relation && tab.schema === schema && tab.table === table) ||
        (tab.kind === 'object' &&
          tab.type === type &&
          (tab.name === table || tab.name === item.orgName) &&
          tab.schema === schema &&
          (!tab.table || tab.table === item.table)))
  )
  const editing = $derived(tab?.kind === 'query' && tab.connection === connection)
  const write = $derived(!profile.readonly && (!row.attached || can.editAttached))
  const noun = $derived(type === 'function' ? can.functionTerm : objectNames[type])
  const quote = (name: string) => {
    const q = can.elementsWrapper
    return q + name.replaceAll(q, q + q) + q
  }
  const prefix = $derived(
    row.attached && schema.startsWith(row.attached.name + '.')
      ? quote(row.attached.name) + '.' + quote(schema.slice(row.attached.name.length + 1))
      : quote(schema)
  )
  const name = $derived(
    ((can.schemas || can.attachDatabases?.length) && schema ? prefix + '.' : '') +
      quote(item.orgName ?? table)
  )
  const toggle = () => (databases.expanded[key] = !open)
  const settings = () => databases.openObject(connection, type, schema, table, item.table)
  const show = () => (relation ? databases.openTable(connection, table, schema) : settings())
  const query = () => newQuery(connection, schema, relation ? 'SELECT * FROM ' + name + ';' : '')
  const remove = () => {
    const { channel, args } = drop(type, schema, table)
    return change(session, schema, channel, args)
  }
  let run = $state(false)
  let retry = $state(0)
  async function structure() {
    await show()
    const target = databases.tab
    if (
      target?.kind === 'table' &&
      target.connection === connection &&
      target.schema === schema &&
      target.table === table
    )
      target.view = 'structure'
  }
  async function columns() {
    const fields = await columnsOf(session, schema, table)
    const keys = can.foreigns
      ? await session.ask<TableForeign[]>('get-key-usage', { schema, table }).catch(() => [])
      : []
    return fields.map((field) => ({ field, link: keys.find((k) => k.field === field.name) }))
  }
  const details = $derived.by(() => {
    if (!open) return
    session.revision
    retry
    return columns()
  })
  async function describe() {
    const lines = (await columns()).map(
      ({ field, link }) =>
        '- ' +
        field.name +
        ' ' +
        field.type +
        (field.key === 'pri' ? ', primary key' : '') +
        (link ? ', refers to ' + link.refTable + '.' + link.refField : '')
    )
    await databases.ask({
      kind: 'data',
      title: `Columns of ${name} in ${profile.name} (${engines[profile.engine].label})`,
      lang: 'markdown',
      text: lines.join('\n')
    })
  }
</script>

<TreeRow
  {depth}
  label={table}
  title={noun + ' ' + name + (item.table ? ' on ' + item.table : '')}
  {current}
  open={relation ? open : undefined}
  ontoggle={relation ? toggle : undefined}
  onclick={show}
  drag={name}
>
  {#snippet icon()}
    {#if favorite && type === 'table'}<Star class="size-3.5 fill-current text-muted-foreground" />
    {:else if type === 'table'}<Table class="size-3.5 text-faint" />
    {:else if relation}<Eye class="size-3.5 text-faint" />
    {:else}<Braces class="size-3.5 text-faint" />{/if}
  {/snippet}
  <span class="truncate">{table}</span>
  <span class="ml-auto flex shrink-0 gap-2 text-xs text-faint tabular">
    {#if typeof item.rows === 'number' && item.rows >= 0}<span title={item.rows + ' rows'}
        >{compact(item.rows)}</span
      >{/if}
    {#if typeof item.size === 'number' && Number.isFinite(item.size)}{size(item.size)}{/if}
    {#if typeof item.enabled === 'boolean'}{item.enabled ? 'Enabled' : 'Disabled'}{/if}
  </span>
  {#snippet menu()}
    <ContextMenu.Item onSelect={show}
      >{#if relation}<Table />{:else}<Open />{/if}{relation ? 'Open rows' : 'Open'}</ContextMenu.Item
    >
    {#if relation}
      <ContextMenu.Item onSelect={structure}><Properties />Show structure</ContextMenu.Item>
      {#if can[(type + 'Settings') as keyof typeof can] && write}<ContextMenu.Item onSelect={settings}
          ><Pencil />Edit table</ContextMenu.Item
        >{/if}
      {#if type === 'table'}<ContextMenu.Item onSelect={() => star(favoriteKey(schema, table))}
          >{#if favorite}<StarOff />{:else}<Star />{/if}{favorite
            ? 'Remove from favorites'
            : 'Add to favorites'}</ContextMenu.Item
        >{/if}
    {/if}
    {#if (type === 'routine' && can.procedureCall) || (type === 'function' && can.functionCall)}
      <ContextMenu.Item onSelect={() => (run = true)}><Play />Run {noun}</ContextMenu.Item>
    {/if}
    <ContextMenu.Item onSelect={query}><Code />New query</ContextMenu.Item>
    {#if editing}<ContextMenu.Item onSelect={() => setTimeout(() => databases.insertText?.(name), 60)}
        ><Insert />Insert name in editor</ContextMenu.Item
      >{/if}
    <ContextMenu.Item onSelect={() => databases.copy(name, 'Copied name')}
      ><Copy />Copy name</ContextMenu.Item
    >
    {#if relation}<ContextMenu.Item onSelect={() => attempt(describe)}
        ><Message />Send structure to chat</ContextMenu.Item
      >{/if}
    {#if type === 'table'}
      {#if can.tableDdl}<ContextMenu.Item
          onSelect={() =>
            attempt(async () =>
              databases.copy(
                await session.ask<string>('get-table-ddl', { schema, table }),
                'Copied DDL'
              )
            )}><FileCode />Copy DDL</ContextMenu.Item
        >{/if}
      {#if can.schemaExport && !row.attached}<ContextMenu.Item
          onSelect={() => (databases.dialog = { kind: 'export', connection, schema, tables: [table] })}
          ><Download />Export</ContextMenu.Item
        >{/if}
      {#if can.copyTo?.length && !row.attached}<ContextMenu.Item
          onSelect={() =>
            (databases.dialog = { kind: 'copySchema', connection, schema, tables: [table] })}
          ><FilesIcon />Copy table</ContextMenu.Item
        >{/if}
      {#if write}
        <ContextMenu.Separator />
        {#if can.dataImport?.length}<ContextMenu.Item
            onSelect={() => (databases.dialog = { kind: 'importFile', connection, schema, table })}
            ><Upload />Import file</ContextMenu.Item
          >{/if}
        <ContextMenu.Item
          onSelect={() => (databases.dialog = { kind: 'fakeRows', connection, schema, table })}
          ><Dices />Generate fake rows</ContextMenu.Item
        >
        {#if can.tableDuplicate}<ContextMenu.Item
            onSelect={() => change(session, schema, 'duplicate-table', { schema, table })}
            ><CopyPlus />Duplicate table</ContextMenu.Item
          >{/if}
        <ContextMenu.Item
          tone="danger"
          onSelect={() => change(session, schema, 'truncate-table', { schema, table, force: false })}
          ><Eraser />Truncate table</ContextMenu.Item
        >
        {#if can.tableTruncateDisableFKCheck}<ContextMenu.Item
            tone="danger"
            onSelect={() => change(session, schema, 'truncate-table', { schema, table, force: true })}
            ><Eraser />Truncate without foreign key checks</ContextMenu.Item
          >{/if}
      {/if}
    {/if}
    {#if write}
      {#if (type === 'trigger' && can.triggerEnableDisable) || type === 'scheduler'}
        <ContextMenu.Item
          onSelect={() =>
            change(session, schema, 'toggle-' + type, { schema, [type]: table, enabled: item.enabled })}
          ><Power />{item.enabled ? 'Disable' : 'Enable'} {noun}</ContextMenu.Item
        >
      {/if}
      <ContextMenu.Item tone="danger" onSelect={remove}><Trash />Drop {noun}</ContextMenu.Item>
    {/if}
  {/snippet}
</TreeRow>
{#if details}
  <div transition:slide>
    {#await details}<div in:fade class="py-1 pl-16"><Spinner /></div>
    {:then fields}
      <Window items={fields} depth={depth + 1}
        >{#snippet children({ field, link })}
          <TreeRow
            depth={depth + 1}
            label={field.name}
            title={field.name +
              ' ' +
              field.type +
              (link ? ' references ' + link.refTable + '.' + link.refField : '')}
            onclick={() => (editing ? databases.insertText?.(quote(field.name)) : show())}
            drag={quote(field.name)}
          >
            <span class="truncate font-mono text-xs text-muted-foreground">{field.name}</span>
            <KeyIcon
              column={{
                primary: field.key === 'pri',
                indexed: field.key === 'uni' ? 'unique' : undefined,
                foreign: link && { column: field.name, table: link.refTable, to: link.refField }
              }}
            />
            <span class="ml-auto max-w-[45%] truncate text-xs text-faint">{field.type}</span>
            {#snippet menu()}
              {#if editing}<ContextMenu.Item
                  onSelect={() => setTimeout(() => databases.insertText?.(quote(field.name)), 60)}
                  ><Insert />Insert name in editor</ContextMenu.Item
                >{/if}
              <ContextMenu.Item onSelect={() => databases.copy(field.name, 'Copied name')}
                ><Copy />Copy name</ContextMenu.Item
              >
              {#if link}<ContextMenu.Item
                  onSelect={() => databases.openTable(connection, link.refTable, link.refSchema)}
                  ><Open />Open {link.refTable}</ContextMenu.Item
                >{/if}
            {/snippet}
          </TreeRow>
        {/snippet}</Window
      >
    {:catch error}<div in:fade class="pl-8 text-xs text-destructive">
        {error.message}
        <Button variant="secondary" size="xs" onclick={() => retry++}>Retry</Button>
      </div>
    {/await}
  </div>
{/if}
{#if run}<Routine
    {session}
    {schema}
    name={table}
    procedure={type === 'routine'}
    close={() => (run = false)}
  />{/if}
