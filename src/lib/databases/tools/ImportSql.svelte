<script lang="ts">
  import { Button, Dialog, Select, Spinner, Input } from '$lib/ui'
  import { slide } from '$lib/ui/motion'
  import { chooseFile } from '../engine'
  import { message, options, task, type Props } from './helpers'
  import type { ScriptFileSchemas } from 'common/interfaces/importer'
  import {
    importDestination,
    FILE_SCHEMAS,
    NEW_SCHEMA,
    proposedTarget,
    targetSchemas
  } from './importTarget'
  let { session, schema, close }: Props = $props()
  let newName = $state(''),
    file = $state(''),
    entry = $state(''),
    target = $state(''),
    busy = $state(false),
    error = $state(''),
    meta = $state.raw<ScriptFileSchemas>()
  async function read(name?: string) {
    busy = true
    error = ''
    try {
      if (name === undefined) {
        const path = await chooseFile({ title: 'Import SQL', extensions: ['sql', 'gz', 'zip'] })
        if (!path) return
        file = path
      }
      entry = name ?? ''
      meta = undefined
      let info = await session.ask<ScriptFileSchemas>('read-script-schemas', {
        file,
        type: session.client,
        entry: entry || undefined
      })
      if (!entry && info.entries?.length > 1) {
        entry = info.entries[0]
        info = await session.ask<ScriptFileSchemas>('read-script-schemas', {
          file,
          type: session.client,
          entry
        })
      }
      meta = info
      entry = entry || info.entries?.[0] || ''
      target = session.can.schemas
        ? proposedTarget(session.schemas, info, schema)
        : schema || session.schemas[0]?.name
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
  async function run() {
    busy = true
    error = ''
    try {
      if (target === NEW_SCHEMA) {
        await session.ask('create-schema', { name: newName.trim() })
        target = newName.trim()
        await session.read()
      }
      const result = await session.ask('import-sql', {
        type: session.client,
        file,
        entry: entry || undefined,
        taskId: task(),
        ...importDestination(session.schemas, !!session.can.schemas, target, target, meta ?? null)
      })
      if (!result?.cancelled) {
        await session.read()
        close()
      }
    } catch (e) {
      error = message(e)
    } finally {
      busy = false
    }
  }
</script>

<Dialog title="Import SQL" description={schema} {close} class="w-[min(600px,94vw)]">
  <div class="grid gap-3 text-sm">
    <div class="flex items-center gap-3">
      <Button disabled={busy} variant="outline" onclick={() => read()}>Browse</Button><span
        class="truncate font-mono text-xs"
        title={file}>{file || 'SQL, gzip or ZIP'}</span
      >
    </div>
    {#if meta}
      <div transition:slide class="grid gap-2">
        {#if meta.entries?.length > 1}<Select
            aria-label="Archive entry"
            value={entry}
            options={options(meta.entries)}
            onChange={(v) => read(String(v))}
          />{/if}
        {#if meta.schemas.length}<p>Script schemas · {meta.schemas.join(', ')}</p>{/if}
        {#if meta.databases?.length}<p class="text-waiting">
            References databases · {meta.databases.join(', ')}
          </p>{/if}
        {#if session.can.schemas}<span>Destination</span>
          <Select
            aria-label="Destination"
            bind:value={target}
            options={[
              ...(['fixed', 'replaceable'].includes(meta.choice)
                ? [{ label: 'Schemas in the file', value: FILE_SCHEMAS }]
                : []),
              ...options(meta.choice === 'fixed' ? [] : targetSchemas(session.schemas)),
              ...(meta.choice === 'fixed' ? [] : [{ value: NEW_SCHEMA, label: 'New schema' }])
            ]}
          />
          {#if target === NEW_SCHEMA}<Input placeholder="Schema name" bind:value={newName} />{/if}{/if}
        <p class="text-waiting">The script can replace existing objects and data.</p>
      </div>
    {/if}
    {#if error}<p class="text-destructive">{error}</p>{/if}
  </div>
  {#snippet footer()}<Button variant="ghost" onclick={close}>{busy ? 'Hide' : 'Cancel'}</Button><Button
      disabled={busy ||
        !meta ||
        !target ||
        (target === NEW_SCHEMA && (!newName.trim() || !!session.schema(newName.trim())))}
      onclick={run}
      >{#if busy}<Spinner />{/if}Import SQL</Button
    >{/snippet}
</Dialog>
