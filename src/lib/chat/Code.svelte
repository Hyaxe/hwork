<script lang="ts">
  import Copy from '@lucide/svelte/icons/copy'
  import Check from '@lucide/svelte/icons/check'
  import Database from '@lucide/svelte/icons/database'
  import Highlight from './Highlight.svelte'
  import { databases } from '$lib/databases/state.svelte'
  import { app } from '$lib/app/app.svelte'

  let { code, lang = '', live = false }: { code: string; lang?: string; live?: boolean } = $props()
  let copied = $state(false)
  const sql = $derived(/^(sql|mysql|postgres|pgsql|tsql|sqlite)$/i.test(lang))
  const connection = $derived(
    app.resources.find(
      (r) => r.kind === 'databases' && app.thread?.links?.includes('databases:' + r.id)
    ) ?? app.resources.find((r) => r.kind === 'databases')
  )
  async function copy() {
    await navigator.clipboard.writeText(code)
    copied = true
    setTimeout(() => (copied = false), 1200)
  }
</script>

<div class="group/code my-3 overflow-hidden rounded-lg border bg-well">
  <div class="flex h-8 items-center gap-1 pr-1 pl-3 text-xs text-faint">
    <span>{lang || 'text'}</span>
    <span class="ml-auto flex">
      {#if sql && connection && !live}
        <button
          class="flex h-6 items-center gap-1.5 rounded-sm px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
          onclick={() => {
            app.go('databases')
            void databases.openConnection(connection.id, code)
          }}><Database class="size-3.5" />Open in {connection.name}</button
        >
      {/if}
      <button
        aria-label="Copy code"
        class="grid size-6 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        onclick={copy}
        >{#if copied}<Check class="size-3.5 text-positive" />{:else}<Copy
            class="size-3.5"
          />{/if}</button
      >
    </span>
  </div>
  <div class="overflow-x-auto px-3 pb-3 font-mono text-(length:--code-size) leading-[1.6]">
    <Highlight {code} {lang} {live} />
  </div>
</div>
