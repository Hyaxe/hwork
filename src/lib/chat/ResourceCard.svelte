<script lang="ts">
  import Server from '@lucide/svelte/icons/server'
  import Database from '@lucide/svelte/icons/database'
  import Up from '@lucide/svelte/icons/arrow-up-right'
  import { Button, Spinner } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { databases } from '$lib/databases/state.svelte'
  import { servers } from '$lib/servers/state.svelte'
  import { app } from '$lib/app/app.svelte'
  import type { ItemOf } from '$lib/app/types'
  import { tableOf, textOf } from './work'

  let { item }: { item: ItemOf<'tool'> } = $props()
  let expanded = $state(false)
  const resource = $derived(item.resource!)
  const known = $derived(app.resources.find((r) => r.kind === resource.kind && r.id === resource.id))
  const input = $derived((item.input ?? {}) as Record<string, string>)
  const statement = $derived(input.sql ?? input.command ?? input.path ?? '')
  const table = $derived(tableOf(item.output))
  const output = $derived(table ? '' : textOf(item.output))
  const rows = $derived(table ? table.rows.slice(0, expanded ? 200 : 6) : [])
  const numeric = $derived(
    table?.columns.map((_, i) => table.rows.every((r) => r[i] == null || typeof r[i] === 'number')) ??
      []
  )

  function openResource() {
    if (resource.kind === 'databases') {
      app.go('databases')
      void databases.openConnection(resource.id, input.sql)
    } else {
      app.go('servers')
      void servers.openServer(resource.id)
    }
  }
</script>

<section class="my-3 overflow-hidden rounded-lg border bg-well" aria-label="{resource.name} result">
  <header class="flex h-9 items-center gap-2 border-b bg-background pr-1 pl-3 text-xs">
    {#if item.status === 'running'}<Spinner />{:else if resource.kind === 'databases'}<Database
        class="size-3.5 text-muted-foreground"
      />{:else}<Server class="size-3.5 text-muted-foreground" />{/if}
    <span class="font-medium">{resource.name}</span>
    {#if known?.environment === 'production'}<span transition:fade class="text-waiting">production</span
      >{/if}
    {#if table}<span transition:fade class="text-faint tabular"
        >{(table.total ?? table.rows.length).toLocaleString('en')} rows</span
      >{/if}
    {#if item.status === 'failed'}<span in:fade class="text-destructive">Failed</span
      >{:else if item.status === 'declined'}<span in:fade class="text-muted-foreground"
        >Not allowed</span
      >{/if}
    <Button variant="ghost" size="xs" class="ml-auto" onclick={openResource}
      >{resource.kind === 'databases'
        ? 'Open query'
        : (known?.protocol ?? 'ssh') === 'ssh'
          ? 'Open terminal'
          : known?.protocol === 'rdp'
            ? 'Open desktop'
            : 'Open files'}<Up /></Button
    >
  </header>
  {#if statement}
    <pre
      transition:slide
      class="max-h-28 overflow-auto px-3 py-2 font-mono text-xs leading-[1.55] whitespace-pre-wrap text-secondary-foreground">{resource.kind ===
        'servers' && input.command
        ? '$ '
        : ''}{statement}</pre>
  {/if}
  {#if table}
    <div in:fade class="max-h-96 overflow-auto border-t">
      <table class="w-full text-xs tabular">
        <thead class="sticky top-0 bg-well text-left text-muted-foreground"
          ><tr
            >{#each table.columns as column, i}<th
                class={[
                  'border-b px-3 py-1.5 font-medium whitespace-nowrap',
                  numeric[i] && 'text-right'
                ]}>{column}</th
              >{/each}</tr
          ></thead
        >
        <tbody>
          {#each rows as row}
            <tr class="hover:bg-muted"
              >{#each row as cell, i}<td
                  class={[
                    'max-w-72 truncate px-3 py-1 font-mono whitespace-nowrap',
                    numeric[i] && 'text-right'
                  ]}
                  title={String(cell ?? '')}
                  >{#if cell == null}<span in:fade class="text-faint">null</span>{:else}{typeof cell ===
                    'object'
                      ? JSON.stringify(cell)
                      : cell}{/if}</td
                >{/each}</tr
            >
          {/each}
        </tbody>
      </table>
    </div>
    {#if table.rows.length > 6}
      <button
        transition:fade
        class="h-8 w-full border-t text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        onclick={() => (expanded = !expanded)}
        >{expanded ? 'Show less' : 'Show all ' + table.rows.length}</button
      >
    {/if}
  {:else if output}
    <pre
      in:fade
      class="max-h-72 overflow-auto border-t px-3 py-2 font-mono text-xs leading-[1.55] whitespace-pre-wrap text-muted-foreground">{output}</pre>
  {/if}
</section>
