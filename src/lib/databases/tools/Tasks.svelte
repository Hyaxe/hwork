<script lang="ts">
  import { onMount } from 'svelte'
  import { Button, Popover, Spinner } from '$lib/ui'
  import { slide, flip } from '$lib/ui/motion'
  import { engine } from '../engine'
  import { sessions, type TaskInfo } from '../sessions.svelte'
  import { databases } from '../state.svelte'
  import { app } from '$lib/app/app.svelte'
  import { words } from './helpers'

  const tasks = $derived(sessions.tasks)
  const running = $derived(tasks.filter((t) => t.status === 'running').length)
  onMount(() => {
    const before = sessions.tasks
    void engine<TaskInfo[]>('', 'get-tasks')
      .then((rows) => {
        if (before === sessions.tasks) sessions.tasks = rows
      })
      .catch((e) => app.error(e))
  })
  function act(id?: string) {
    void engine('', id ? 'cancel-task' : 'clear-tasks', { id }).catch((e) => app.error(e))
  }
</script>

{#if tasks.length}
  <div transition:slide class="shrink-0">
    <Popover.Root
      ><Popover.Trigger
        class="flex h-7 items-center gap-1 rounded-md px-2 text-xs hover:bg-accent {tasks.some(
          (t) => t.status === 'error'
        )
          ? 'text-destructive'
          : ''}"
        >{#if running}<Spinner />{/if}Tasks {running || tasks.length}</Popover.Trigger
      >
      <Popover.Content align="end" class="w-96 p-3">
        <div class="flex items-center justify-between">
          <b>Database tasks</b><Button
            variant="ghost"
            size="sm"
            disabled={running === tasks.length}
            onclick={() => act()}>Clear finished</Button
          >
        </div>
        <div class="max-h-[60vh] overflow-auto">
          {#each tasks.toReversed() as t (t.id)}
            <section transition:slide animate:flip class="mt-2 border-t pt-2 text-xs break-words">
              <div class="flex items-center gap-2">
                <span class="grow">{words(t.kind)} · {databases.profile(t.uid)?.name} · {t.schema}</span
                ><span class={t.status === 'error' ? 'text-destructive' : ''}>{t.status}</span>
                {#if t.status === 'running'}<Button
                    size="xs"
                    variant="outline"
                    onclick={() => act(t.id)}>Cancel</Button
                  >{/if}
              </div>
              <div class="text-muted-foreground">
                {t.file ||
                  t.targetFile ||
                  (t.targetUid
                    ? [databases.profile(t.targetUid)?.name, t.targetSchema].filter(Boolean).join('.')
                    : t.tables?.join(', '))}
                {#if t.status === 'running'}
                  {t.progress.op?.toLowerCase() ?? ''} {t.progress.item ?? ''}
                {/if}
              </div>
              {#if t.status === 'running' && t.progress.percentage != null}<progress
                  class="w-full"
                  max="100"
                  value={t.progress.percentage}
                ></progress>{Math.round(t.progress.percentage)}%{/if}
              {#if t.progress.rows != null}
                {t.progress.rows} rows{/if}{#if t.progress.queryCount != null}
                {t.progress.queryCount} statements{/if}
              {#if t.error}<p class="text-destructive">{t.error}</p>{/if}
              {#each [...t.errors.map((e) => e.message), ...(t.warnings ?? []).map(({ code, ...data }) => words(code) + ' · ' + Object.values(data).join(', '))] as note}<p
                  class="text-waiting"
                >
                  {note}
                </p>{/each}
            </section>
          {/each}
        </div></Popover.Content
      ></Popover.Root
    >
  </div>
{/if}
