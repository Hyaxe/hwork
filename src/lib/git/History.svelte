<script lang="ts">
  import Chevron from '@lucide/svelte/icons/chevron-right'
  import Copy from '@lucide/svelte/icons/copy'
  import Mention from '@lucide/svelte/icons/at-sign'
  import Commits from '@lucide/svelte/icons/git-commit-horizontal'
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'
  import { Button, Empty, Spinner, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { preferences } from '$lib/settings/preferences.svelte'
  import Counts from './Counts.svelte'
  import DiffView from './DiffView.svelte'
  import { splitPatch } from './diff'
  import { mentionCode } from './mention'
  import type { Commit, Repository } from './state.svelte'

  let { repo, split }: { repo: Repository; split: boolean } = $props()
  let open = $state('')
  const patches = new SvelteMap<string, { files: ReturnType<typeof splitPatch>; error?: string }>()
  const files = new SvelteSet<string>()

  async function toggle(commit: Commit) {
    open = open === commit.hash ? '' : commit.hash
    if (!open || patches.has(commit.hash)) return
    try {
      const list = splitPatch(await repo.api<string>('commitDiff', { commit: commit.hash }))
      patches.set(commit.hash, { files: list })
      if (list.length === 1) files.add(commit.hash + list[0].path)
    } catch (error) {
      patches.set(commit.hash, { files: [], error: (error as Error).message })
    }
  }
</script>

{#if !repo.history}
  <div in:fade class="m-auto"><Spinner class="size-5" /></div>
{:else if !repo.history.length}
  <Empty icon={Commits} title="No commits yet" text="Commits on this branch show up here." />
{:else}
  <ol in:fade class="min-h-0 grow overflow-y-auto overscroll-contain py-1">
    {#each repo.history as commit, i (commit.hash)}
      {@const active = open === commit.hash}
      {@const patch = patches.get(commit.hash)}
      <li animate:flip transition:slide>
        <div
          class={[
            'group/commit flex items-center pr-1.5',
            active ? 'sticky top-0 z-[2] bg-background' : 'hover:bg-muted'
          ]}
        >
          <button
            class="flex min-w-0 grow items-center gap-1.5 py-1.5 pl-2.5 text-left outline-offset-[-2px]"
            aria-expanded={active}
            onclick={() => toggle(commit)}
          >
            <Chevron
              class={['size-3.5 text-faint transition-transform duration-120', active && 'rotate-90']}
            />
            <span class="min-w-0 grow">
              <span class="block truncate text-sm">{commit.subject}</span>
              <span class="flex gap-1.5 text-xs text-faint"
                ><span class="truncate">{commit.author}</span><span aria-hidden="true">·</span><span
                  class="shrink-0">{commit.age}</span
                >{#if repo.status?.upstream && i < repo.status.ahead}<span
                    transition:fade
                    aria-hidden="true">·</span
                  ><span transition:fade class="shrink-0 text-muted-foreground">not pushed</span
                  >{/if}</span
              >
            </span>
          </button>
          <span class="hidden group-focus-within/commit:flex group-hover/commit:flex">
            <Tip text="Mention in chat">
              {#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Mention commit in chat"
                  onclick={() => app.insert('commit ' + commit.short + ' (' + commit.subject + ') ')}
                  ><Mention /></Button
                >{/snippet}
            </Tip>
            <Tip text="Copy hash">
              {#snippet children({ props })}<Button
                  {...props}
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Copy commit hash"
                  onclick={() =>
                    navigator.clipboard.writeText(commit.hash).then(() => app.toast('Hash copied'))}
                  ><Copy /></Button
                >{/snippet}
            </Tip>
          </span>
          <span class="shrink-0 pr-1.5 pl-2 font-mono text-2xs text-faint">{commit.short}</span>
        </div>
        {#if active}
          <div transition:slide class="border-y">
            {#if !patch}<div in:fade class="flex h-14 items-center justify-center"><Spinner /></div>
            {:else if patch.error || !patch.files.length}<p
                in:fade
                class="px-4 py-3 text-sm text-muted-foreground"
              >
                {patch.error ?? 'This commit changed no files.'}
              </p>
            {:else}
              {#each patch.files as file (file.path)}
                {@const key = commit.hash + file.path}
                {@const at = file.path.lastIndexOf('/') + 1}
                <button
                  class="flex h-[30px] w-full min-w-0 items-center gap-1.5 pr-3 pl-6 text-left outline-offset-[-2px] hover:bg-muted"
                  aria-expanded={files.has(key)}
                  title={file.path}
                  onclick={() => (files.has(key) ? files.delete(key) : files.add(key))}
                  ><Chevron
                    class={[
                      'size-3.5 text-faint transition-transform duration-120',
                      files.has(key) && 'rotate-90'
                    ]}
                  /><span class="flex min-w-0 grow items-baseline gap-2"
                    ><span
                      class={[
                        'truncate',
                        file.change === 'delete' && 'text-muted-foreground line-through'
                      ]}>{file.path.slice(at)}</span
                    >{#if at}<span
                        transition:fade
                        class="min-w-0 shrink-[4] truncate text-xs text-faint"
                        >{file.path.slice(0, at - 1)}</span
                      >{/if}</span
                  >{#if file.change === 'rename'}<span
                      transition:fade
                      class="shrink-0 text-xs text-faint">renamed</span
                    >{/if}<Counts
                    added={file.binary ? null : file.added}
                    removed={file.binary ? null : file.removed}
                  /></button
                >
                {#if files.has(key)}
                  <div transition:slide class="border-y">
                    <DiffView
                      diff={file.diff}
                      path={file.path}
                      mode={split ? 'split' : 'unified'}
                      wrap={preferences.values.diffWrap}
                      context={() => repo.fullText({ path: file.path, commit: commit.hash })}
                      mention={(range) =>
                        mentionCode(file.path, range.text, range.from, range.to, range.side === 'old')}
                    />
                  </div>
                {/if}
              {/each}
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ol>
{/if}
