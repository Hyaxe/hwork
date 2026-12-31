<script lang="ts">
  import type { Dialog as Request } from '../state.svelte'
  import { databases } from '../state.svelte'
  import { Dialog, Button, Spinner } from '$lib/ui'
  import Transfer from './Transfer.svelte'
  import Rows from './Rows.svelte'
  import ImportSql from './ImportSql.svelte'
  import { message } from './helpers'
  let {
    dialog,
    close: dismiss
  }: {
    dialog: Extract<Request, { kind: 'export' | 'import' | 'copySchema' | 'importFile' | 'fakeRows' }>
    close: () => void
  } = $props()
  const session = $derived(databases.session(dialog.connection)!)
  const schema = $derived(dialog.schema)
  // A background transfer may finish after another dialog has opened.
  const close = $derived.by(() => {
    const owner = dialog
    return () => {
      if (databases.dialog === owner) dismiss()
    }
  })
  const ready = $derived(session.connect().then(() => (schema ? session.open(schema) : undefined)))
</script>

{#key dialog}
  {#await ready}
    <Dialog title="Reading schema" {close}><Spinner /></Dialog>
  {:then}
    {#if dialog.kind === 'import'}<ImportSql {session} {schema} {close} />
    {:else if dialog.kind === 'importFile' || dialog.kind === 'fakeRows'}<Rows
        {session}
        {schema}
        {close}
        table={dialog.table}
        fileMode={dialog.kind === 'importFile'}
      />
    {:else}<Transfer
        {session}
        {schema}
        {close}
        tables={dialog.tables}
        copy={dialog.kind === 'copySchema'}
      />{/if}
  {:catch e}<Dialog title="Could not read schema" {close}
      >{message(e)}<Button onclick={close}>Close</Button></Dialog
    >
  {/await}
{/key}
