<script lang="ts" module>
  let active = $state('')
  export function openLog(connection: string) {
    active = connection
  }
</script>

<script lang="ts">
  import { Dialog } from 'bits-ui'
  import { Button, Input } from '$lib/ui'
  import { panel } from '$lib/ui/motion'
  import { sessions } from '../sessions.svelte'
  import { databases } from '../state.svelte'
  import { message } from './helpers'
  let { connection }: { connection: string } = $props()
  let search = $state(''),
    error = $state('')
  const session = $derived(databases.session(active))
  $effect(() => {
    const s = session
    if (!s) return
    search = ''
    error = ''
    sessions.watched.add(s.id)
    void s.readLog().catch((e) => (error = message(e)))
    return () => {
      sessions.watched.delete(s.id)
    }
  })
</script>

<Dialog.Root open={!!session} onOpenChange={(open) => openLog(open ? connection : '')}>
  {#if connection}<Dialog.Trigger
      class="shrink-0 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent"
      >SQL log</Dialog.Trigger
    >{/if}
  {#if session}
    <Dialog.Portal
      ><Dialog.Overlay class="fixed inset-0 z-40 bg-black/30" />
      <Dialog.Content
        class="surface-float fixed inset-y-0 right-0 z-50 flex w-[min(520px,92vw)] flex-col outline-none"
      >
        <div transition:panel={{ side: 'right' }} class="flex min-h-0 flex-col gap-3 p-4 text-sm">
          <div class="flex items-center justify-between">
            <Dialog.Title>SQL log · {databases.profile(active)?.name}</Dialog.Title><Dialog.Close
              >Close</Dialog.Close
            >
          </div>
          <Dialog.Description class="text-xs text-muted-foreground"
            >Latest 300 statements and errors, newest first</Dialog.Description
          >
          <Input placeholder="Filter statements" bind:value={search} />
          {#if error}<p class="text-destructive">{error}</p>{/if}
          <div class="overflow-auto">
            {#each session.log
              .filter((r) => r.text.toLowerCase().includes(search.toLowerCase()))
              .reverse() as row}
              <div class="border-t py-2">
                <div class="flex items-center justify-between text-xs text-muted-foreground">
                  {new Date(row.time).toLocaleTimeString()}<Button
                    size="xs"
                    variant="ghost"
                    onclick={() => navigator.clipboard.writeText(row.text)}>Copy</Button
                  >
                </div>
                <pre
                  class="text-xs break-all whitespace-pre-wrap {row.level === 'error'
                    ? 'text-destructive'
                    : ''}">{row.text}</pre>
              </div>
            {:else}No matching statements.{/each}
          </div>
        </div>
      </Dialog.Content></Dialog.Portal
    >
  {/if}</Dialog.Root
>
