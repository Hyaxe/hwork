<script lang="ts">
  import { onMount } from 'svelte'
  import { Button, Spinner } from '$lib/ui'
  import { call } from '$lib/api'
  import { app } from '$lib/app/app.svelte'
  import Row from './Row.svelte'
  import Section from './Section.svelte'

  type Summary = {
    threads: number
    turns: number
    bytes: number
    catalog: number
    platform: string
    electron: string
    node: string
    sqlite: string
  }
  type Transfer = { chats: number; turns: number; redacted: number }
  let stats = $state<Summary>()
  let busy = $state('')
  const size = (bytes: number) =>
    bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB'
  const count = (value: number, noun: string) =>
    value.toLocaleString('en') + ' ' + noun + (value === 1 ? '' : 's')
  const summary = async () =>
    (stats = await call<Summary>('workspace', 'maintenance', { op: 'summary' }))
  onMount(() => void summary().catch((error) => app.error(error)))

  async function run(op: 'export' | 'restore' | 'integrity') {
    busy = op
    try {
      const result = await call<(Transfer & { ok?: boolean }) | null>('workspace', 'maintenance', {
        op
      })
      if (op === 'integrity')
        app.toast(
          result?.ok
            ? 'The workspace file is healthy'
            : 'The workspace file is damaged. Export your chats before you change anything.',
          result?.ok ? 'success' : 'error'
        )
      else if (result) {
        const hidden = result.redacted
          ? '. ' + count(result.redacted, 'field') + ' with secrets removed'
          : ''
        app.toast(
          (op === 'export' ? 'Exported ' : 'Restored to the archive: ') +
            count(result.chats, 'chat') +
            hidden,
          'success'
        )
        if (op === 'restore') await app.refresh()
      }
      await summary()
    } catch (error) {
      app.error(error)
    } finally {
      busy = ''
    }
  }
  const details = $derived(
    stats
      ? 'hwork on ' +
          stats.platform +
          (stats.electron === 'Unavailable' ? '' : ', Electron ' + stats.electron) +
          ', Node ' +
          stats.node +
          ', SQLite ' +
          stats.sqlite
      : ''
  )
</script>

<Section title="Backup">
  <Row
    id="backup"
    label="Export chats"
    hint="Finished conversations, archived ones too, in one readable file. Accounts and permissions are left out."
  >
    <Button variant="secondary" disabled={!!busy} onclick={() => run('export')}
      >{#if busy === 'export'}<Spinner />{/if}Export…</Button
    >
  </Row>
  <Row label="Restore chats" hint="Adds copies to the archive. Existing threads do not change.">
    <Button variant="secondary" disabled={!!busy} onclick={() => run('restore')}
      >{#if busy === 'restore'}<Spinner />{/if}Restore…</Button
    >
  </Row>
</Section>
<Section title="Storage">
  <Row
    id="storage"
    label="Workspace file"
    hint={stats
      ? size(stats.bytes) +
        ' for ' +
        count(stats.threads, 'thread') +
        ' and ' +
        count(stats.turns, 'message')
      : undefined}
  >
    <Button variant="ghost" disabled={!!busy} onclick={() => run('integrity')}
      >{#if busy === 'integrity'}<Spinner />{/if}Check for damage</Button
    >
  </Row>
  <Row label="Version details" hint={details || undefined}>
    <Button
      variant="ghost"
      disabled={!details}
      onclick={() =>
        navigator.clipboard.writeText(details).then(() => app.toast('Version details copied'))}
      >Copy</Button
    >
  </Row>
</Section>
