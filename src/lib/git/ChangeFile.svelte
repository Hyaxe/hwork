<script lang="ts">
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import Plus from '@lucide/svelte/icons/plus'
  import Minus from '@lucide/svelte/icons/minus'
  import Undo from '@lucide/svelte/icons/undo-2'
  import Mention from '@lucide/svelte/icons/at-sign'
  import Open from '@lucide/svelte/icons/file-symlink'
  import Copy from '@lucide/svelte/icons/copy'
  import Check from '@lucide/svelte/icons/check'
  import { Button, ContextMenu, Spinner, Tip } from '$lib/ui'
  import { fade, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { files } from '$lib/files/state.svelte'
  import { preferences } from '$lib/settings/preferences.svelte'
  import DiffView from './DiffView.svelte'
  import Counts from './Counts.svelte'
  import { mentionCode, mentionPath } from './mention'
  import type { Entry, Repository } from './state.svelte'
  import type { Hunk } from './diff'

  let {
    item,
    repo,
    split,
    depth = 0,
    bare = false,
    discard
  }: {
    item: Entry
    repo: Repository
    split: boolean
    depth?: number
    /** Inside the tree the folder is already on screen. */
    bare?: boolean
    discard: (request: { paths: string[]; hunk?: Hunk }) => void
  } = $props()

  const at = $derived(item.path.lastIndexOf('/') + 1)
  const open = $derived(repo.open.has(item.key))
  const diff = $derived(repo.diffs.get(item.key))
  const untracked = $derived(item.code === '?')
  const deleted = $derived(item.code === 'D')
  const state = $derived(
    item.conflict
      ? { letter: '!', label: 'Conflict', tone: 'text-destructive' }
      : ({
          '?': { letter: 'U', label: 'New, untracked', tone: 'text-positive' },
          A: { letter: 'A', label: 'Added', tone: 'text-positive' },
          D: { letter: 'D', label: 'Deleted', tone: 'text-destructive' },
          R: { letter: 'R', label: 'Renamed from ' + item.oldPath, tone: 'text-muted-foreground' }
        }[item.code] ?? { letter: 'M', label: 'Modified', tone: 'text-muted-foreground' })
  )
  const flip = () => (item.staged ? repo.unstage([item.path]) : repo.stage([item.path]))
  const flipLabel = $derived(item.conflict ? 'Mark as resolved' : item.staged ? 'Unstage' : 'Stage')
</script>

{#snippet hunkActions(hunk: Hunk)}
  {#snippet act(label: string, Icon: typeof Plus, run: () => void)}
    <Tip text={label}>
      {#snippet children({ props })}<Button
          {...props}
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          disabled={!!repo.busy}
          onclick={run}><Icon /></Button
        >{/snippet}
    </Tip>
  {/snippet}
  {@render act('Mention this change in chat', Mention, () =>
    mentionCode(
      item.path,
      hunk.lines
        .filter((l) => l.kind !== 'removed')
        .map((l) => l.text)
        .join('\n') || hunk.lines.map((l) => l.text).join('\n'),
      hunk.nextStart,
      hunk.nextEnd - 1
    )
  )}
  {#if !untracked && !item.conflict}
    {#if item.staged}
      {@render act('Unstage this change', Minus, () => repo.hunk(item.path, hunk.patch, 'unstage'))}
    {:else}
      {@render act('Discard this change', Undo, () => discard({ paths: [item.path], hunk }))}
      {@render act('Stage this change', Plus, () => repo.hunk(item.path, hunk.patch, 'stage'))}
    {/if}
  {/if}
{/snippet}

<li transition:slide class="min-w-0">
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <div
          {...props}
          class={[
            'group/file relative flex h-[30px] items-center pr-1.5 transition-colors',
            open
              ? 'sticky top-8 z-[2] border-b bg-background'
              : 'hover:bg-muted has-focus-visible:bg-muted'
          ]}
        >
          <button
            class="flex h-full min-w-0 grow items-center gap-1.5 text-left outline-offset-[-2px]"
            style:padding-left="{10 + depth * 14}px"
            aria-expanded={open}
            title={item.oldPath ? item.oldPath + ' → ' + item.path : item.path}
            onclick={() => repo.toggle(item)}
          >
            <Chevron
              class={['size-3.5 text-faint transition-transform duration-120', open && 'rotate-90']}
            />
            <span class="flex min-w-0 items-baseline gap-2">
              <span
                class={['truncate', deleted ? 'text-muted-foreground line-through' : 'text-foreground']}
                >{item.path.slice(at)}</span
              >
              {#if at && !bare}<span
                  transition:fade
                  class="min-w-0 shrink-[4] truncate text-xs text-faint"
                  >{item.path.slice(0, at - 1)}</span
                >{/if}
            </span>
          </button>
          <div class="hidden shrink-0 pl-1 group-focus-within/file:flex group-hover/file:flex">
            {#if !item.staged && !item.conflict}
              <Tip text={untracked ? 'Delete' : 'Discard'}>
                {#snippet children({ props })}<Button
                    {...props}
                    variant="ghost"
                    size="icon-xs"
                    aria-label={(untracked ? 'Delete ' : 'Discard changes to ') + item.path}
                    disabled={!!repo.busy}
                    onclick={() => discard({ paths: [item.path] })}><Undo /></Button
                  >{/snippet}
              </Tip>
            {/if}
            <Tip text={flipLabel}>
              {#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-xs"
                  aria-label={flipLabel + ' ' + item.path}
                  disabled={!!repo.busy}
                  onclick={flip}
                  >{#if item.conflict}<Check />{:else if item.staged}<Minus />{:else}<Plus
                    />{/if}</Button
                >{/snippet}
            </Tip>
          </div>
          <Counts added={item.added} removed={item.removed} class="pr-1 pl-2" />
          <span class={['w-6 shrink-0 text-center font-mono text-2xs', state.tone]} title={state.label}
            >{state.letter}<span class="sr-only">{state.label}</span></span
          >
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content>
      <ContextMenu.Item onSelect={flip}
        >{#if item.staged}<Minus />{:else}<Plus />{/if}{flipLabel}</ContextMenu.Item
      >
      <ContextMenu.Item onSelect={() => mentionPath(item.path)}
        ><Mention />Mention in chat</ContextMenu.Item
      >
      {#if !deleted}<ContextMenu.Item onSelect={() => files.open(item.path)}
          ><Open />Open file</ContextMenu.Item
        >{/if}
      <ContextMenu.Item
        onSelect={() => navigator.clipboard.writeText(item.path).then(() => app.toast('Path copied'))}
        ><Copy />Copy path</ContextMenu.Item
      >
      {#if !item.staged && !item.conflict}
        <ContextMenu.Separator />
        <ContextMenu.Item tone="danger" onSelect={() => discard({ paths: [item.path] })}
          ><Undo />{untracked ? 'Delete file' : 'Discard changes'}</ContextMenu.Item
        >
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
  {#if open}
    <div transition:slide class="border-b">
      {#if !diff}
        <div in:fade class="flex h-16 items-center justify-center bg-well"><Spinner /></div>
      {:else if diff.error}
        <p in:fade class="bg-well px-4 py-3 text-sm text-muted-foreground">{diff.error}</p>
      {:else}
        <DiffView
          diff={diff.text}
          path={item.path}
          mode={split ? 'split' : 'unified'}
          wrap={preferences.values.diffWrap}
          actions={hunkActions}
          context={untracked ? undefined : () => repo.fullText(item)}
          mention={(range) =>
            mentionCode(item.path, range.text, range.from, range.to, range.side === 'old')}
        />
      {/if}
    </div>
  {/if}
</li>
