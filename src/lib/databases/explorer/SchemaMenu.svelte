<script lang="ts">
  import Code from '@lucide/svelte/icons/square-terminal'
  import Refresh from '@lucide/svelte/icons/rotate-cw'
  import Plus from '@lucide/svelte/icons/plus'
  import Upload from '@lucide/svelte/icons/upload'
  import Workflow from '@lucide/svelte/icons/workflow'
  import Compare from '@lucide/svelte/icons/git-compare'
  import Download from '@lucide/svelte/icons/download'
  import FileCode from '@lucide/svelte/icons/file-code'
  import FilesIcon from '@lucide/svelte/icons/files'
  import Pencil from '@lucide/svelte/icons/pencil'
  import Layers from '@lucide/svelte/icons/layers'
  import Copy from '@lucide/svelte/icons/copy'
  import Trash from '@lucide/svelte/icons/trash-2'
  import { ContextMenu } from '$lib/ui'
  import { databases, objectNames, type ObjectType } from '../state.svelte'
  import type { Profile } from '../types'
  import { types, type Schema } from './model'
  import { attempt, change, newQuery } from './actions'
  let {
    profile,
    row,
    group,
    inline = false
  }: { profile: Profile; row: Schema; group?: ObjectType; inline?: boolean } = $props()
  const connection = $derived(profile.id)
  const schema = $derived(row.name)
  const session = $derived(databases.session(connection)!)
  const can = $derived(session.can)
  const write = $derived(!profile.readonly && (!row.attached || can.editAttached))
  const allowed = $derived(
    types.filter((t) => (!group || group === t) && can[(t + 'Add') as keyof typeof can])
  )
</script>

{#if !inline}
  <ContextMenu.Item onSelect={() => newQuery(connection, schema)}><Code />New query</ContextMenu.Item>
  <ContextMenu.Item onSelect={() => attempt(() => session.read([schema]))}
    ><Refresh />Refresh</ContextMenu.Item
  >
{/if}
{#if write}
  {#each allowed as type (type)}
    <ContextMenu.Item onSelect={() => databases.openObject(connection, type, schema, '')}
      ><Plus />New {type === 'function' ? can.functionTerm : objectNames[type]}</ContextMenu.Item
    >
  {/each}
  {#if (!group || group === 'table') && (can.dataFiles?.length || can.dataImport?.length)}
    <ContextMenu.Item onSelect={() => (databases.dialog = { kind: 'importFile', connection, schema })}
      ><Upload />Import file</ContextMenu.Item
    >
  {/if}
{/if}
{#if !group}
  <ContextMenu.Separator />
  {#if can.tables}<ContextMenu.Item onSelect={() => databases.openTool(connection, 'diagram', schema)}
      ><Workflow />Diagram</ContextMenu.Item
    >{/if}
  {#if !row.attached}
    {#if can.schemaCompare}<ContextMenu.Item
        onSelect={() => databases.openTool(connection, 'compare', schema)}
        ><Compare />Compare schemas</ContextMenu.Item
      >{/if}
    {#if can.schemaExport}<ContextMenu.Item
        onSelect={() => (databases.dialog = { kind: 'export', connection, schema })}
        ><Download />Export</ContextMenu.Item
      >{/if}
    {#if write && can.schemaImport}<ContextMenu.Item
        onSelect={() => (databases.dialog = { kind: 'import', connection, schema })}
        ><FileCode />Import SQL</ContextMenu.Item
      >{/if}
    {#if can.copyTo?.length}<ContextMenu.Item
        onSelect={() => (databases.dialog = { kind: 'copySchema', connection, schema })}
        ><FilesIcon />Copy schema</ContextMenu.Item
      >{/if}
    {#if write && can.schemaEdit}<ContextMenu.Item
        onSelect={() => (databases.dialog = { kind: 'schema', connection, schema })}
        ><Pencil />Edit schema</ContextMenu.Item
      >{/if}
  {:else if can.attachDatabases?.length}
    <ContextMenu.Item onSelect={() => (databases.dialog = { kind: 'attach', connection })}
      ><Layers />Attached databases</ContextMenu.Item
    >
  {/if}
  {#if !inline}<ContextMenu.Item onSelect={() => databases.copy(schema, 'Copied name')}
      ><Copy />Copy name</ContextMenu.Item
    >{/if}
  {#if !row.attached && write && can.schemaDrop}<ContextMenu.Item
      tone="danger"
      onSelect={() => change(session, schema, 'delete-schema', { database: schema })}
      ><Trash />Drop schema {schema}</ContextMenu.Item
    >{/if}
{/if}
