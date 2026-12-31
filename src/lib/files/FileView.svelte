<script lang="ts">
  import Back from '@lucide/svelte/icons/arrow-left'
  import Mention from '@lucide/svelte/icons/at-sign'
  import Eye from '@lucide/svelte/icons/book-open'
  import More from '@lucide/svelte/icons/ellipsis'
  import Copy from '@lucide/svelte/icons/copy'
  import Undo from '@lucide/svelte/icons/undo-2'
  import Shield from '@lucide/svelte/icons/shield-alert'
  import Off from '@lucide/svelte/icons/file-x-2'
  import { Button, Dialog, DropdownMenu, Empty, Spinner, Tip } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import type { Selection } from '$lib/code/editor'
  import Markdown from '$lib/chat/Markdown.svelte'
  import DiffView from '$lib/git/DiffView.svelte'
  import { mentionCode, mentionPath } from '$lib/git/mention'
  import Editor from './Editor.svelte'
  import type { Project } from './project.svelte'

  let {
    project,
    line,
    back
  }: { project: Project; line?: { path: string; line: number; at: number }; back?: () => void } =
    $props()

  const path = $derived(project.current)
  const buffer = $derived(project.buffer)
  const at = $derived(path.lastIndexOf('/') + 1)
  const markdown = $derived(/\.mdx?$/i.test(path))
  let reading = $state(false)
  let selection = $state.raw<Selection | null>(null)
  let comparing = $state(false)
  let reverting = $state(false)
  let warning = $state<(() => void) | null>(null)

  function mention() {
    const part = selection
    const send = () =>
      void (part ? mentionCode(path, part.text, part.from, part.to) : mentionPath(path))
    // Only quoted text leaves the file. A bare path does not.
    if (part && buffer?.disk?.sensitive) warning = send
    else send()
  }
  /** Turns two texts into the plain -old +new form that DiffView lines up. */
  const compared = $derived.by(() => {
    if (!comparing || !buffer?.conflict) return ''
    const side = (text: string, sign: string) =>
      text
        .replace(/\n$/, '')
        .split('\n')
        .map((l) => sign + l)
        .join('\n')
    return side(buffer.conflict.text, '-') + '\n' + side(buffer.text, '+')
  })
</script>

<section class="flex min-h-0 min-w-0 grow flex-col" aria-label="File">
  <header class="flex h-10 shrink-0 items-center gap-1 border-b pr-1.5 pl-1.5">
    {#if back}
      <Tip text="All files">
        {#snippet children({ props })}<Button
            {...props}
            variant="ghost"
            size="icon-sm"
            aria-label="All files"
            onclick={back}><Back /></Button
          >{/snippet}
      </Tip>
    {/if}
    <div class="flex min-w-0 grow items-baseline gap-2 pl-1" title={path}>
      <h3 class="truncate text-sm font-medium">{path.slice(at)}</h3>
      {#if at}<span transition:fade class="min-w-0 shrink-[4] truncate text-xs text-faint"
          >{path.slice(0, at - 1)}</span
        >{/if}
    </div>
    {#if buffer?.disk}
      {#if markdown}
        <Tip text={reading ? 'Edit' : 'Preview'}>
          {#snippet children({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label="Preview"
              aria-pressed={reading}
              onclick={() => (reading = !reading)}><Eye /></Button
            >{/snippet}
        </Tip>
      {/if}
      <Button variant="ghost" size="sm" class="shrink-0" onclick={mention}
        ><Mention class="size-3.5" />{selection
          ? selection.from >= selection.to
            ? 'Mention line ' + selection.from
            : 'Mention lines ' + selection.from + '–' + selection.to
          : 'Mention'}</Button
      >
      {#if buffer.dirty}
        <Tip text="Save" keys="Ctrl S">
          {#snippet children({ props })}<Button
              {...props}
              size="sm"
              disabled={buffer.saving || !!buffer.conflict}
              onclick={() => project.save()}
              >{#if buffer.saving}<Spinner class="size-3.5" />{/if}Save</Button
            >{/snippet}
        </Tip>
      {/if}
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}<Button
              {...props}
              variant="ghost"
              size="icon-sm"
              aria-label="File actions"><More /></Button
            >{/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          <DropdownMenu.Item
            onSelect={() => navigator.clipboard.writeText(path).then(() => app.toast('Path copied'))}
            ><Copy />Copy path</DropdownMenu.Item
          >
          <DropdownMenu.Item
            onSelect={() =>
              navigator.clipboard.writeText(buffer.text).then(() => app.toast('Contents copied'))}
            ><Copy />Copy contents</DropdownMenu.Item
          >
          <DropdownMenu.Separator />
          <DropdownMenu.Item tone="danger" disabled={!buffer.dirty} onSelect={() => (reverting = true)}
            ><Undo />Undo all edits</DropdownMenu.Item
          >
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    {/if}
  </header>

  {#if buffer?.conflict}
    <div transition:fade role="alert" class="shrink-0 border-b px-4 py-2.5">
      <p class="text-sm">
        <span class="font-medium text-waiting">Changed on disk.</span> Something else edited this file while
        you were editing it.
      </p>
      <div class="mt-2 flex flex-wrap gap-1.5">
        <Button size="sm" variant="secondary" onclick={() => (comparing = true)}>Compare</Button>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => ((buffer.disk = buffer.conflict), (buffer.conflict = null))}
          >Keep my edits</Button
        >
        <Button size="sm" variant="ghost" onclick={() => buffer.reset(buffer.conflict!)}
          >Use the disk version</Button
        >
      </div>
    </div>
  {/if}

  <div class="min-h-0 grow bg-well">
    {#if !buffer || (!buffer.disk && !buffer.error)}
      <div in:fade class="flex h-full items-center justify-center"><Spinner /></div>
    {:else if buffer.error}
      <div in:fade class="flex h-full">
        <Empty icon={Off} title="Cannot show this file" text={buffer.error}
          ><Button size="sm" variant="secondary" onclick={() => project.open(path)}>Try again</Button
          ></Empty
        >
      </div>
    {:else if reading && markdown}
      <div in:fade class="h-full overflow-y-auto bg-background px-5 py-4">
        <Markdown
          text={buffer.text}
          base={path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''}
        />
      </div>
    {:else}
      {#key buffer.path + buffer.revision}
        <Editor
          {buffer}
          line={line?.path === path ? line : undefined}
          select={(value) => (selection = value)}
          save={() => void project.save()}
        />
      {/key}
    {/if}
  </div>
  {#if buffer?.disk && (buffer.disk.sensitive || buffer.disk.eol === 'Mixed')}
    <footer
      transition:fade
      class="flex h-7 shrink-0 items-center gap-1.5 border-t px-3 text-xs text-muted-foreground"
    >
      {#if buffer.disk.sensitive}<Shield class="size-3.5 text-waiting" />May contain secrets
      {:else}Mixed line endings are saved as LF{/if}
    </footer>
  {/if}
</section>

{#if comparing && buffer?.conflict}
  <Dialog
    title="Compare versions"
    description="Removed lines are on disk. Added lines are your edits."
    close={() => (comparing = false)}
    class="w-[min(860px,calc(100vw-32px))]"
  >
    <div class="overflow-hidden rounded-lg border"><DiffView diff={compared} {path} /></div>
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (buffer.reset(buffer.conflict!), (comparing = false))}
        >Use the disk version</Button
      >
      <Button
        onclick={() => ((buffer.disk = buffer.conflict), (buffer.conflict = null), (comparing = false))}
        >Keep my edits</Button
      >
    {/snippet}
  </Dialog>
{/if}

{#if reverting && buffer?.disk}
  <Dialog
    title="Undo all edits?"
    description="{path.slice(at)} goes back to the saved version."
    close={() => (reverting = false)}
    class="w-[min(400px,calc(100vw-32px))]"
  >
    {#snippet children()}{/snippet}
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (reverting = false)}>Cancel</Button>
      <Button
        variant="destructive"
        onclick={() => (buffer.reset(buffer.conflict ?? buffer.disk!), (reverting = false))}
        >Undo edits</Button
      >
    {/snippet}
  </Dialog>
{/if}

{#if warning}
  <Dialog
    title="Add possible secrets to the chat?"
    description="This file looks like it holds passwords or keys. The selected lines are sent to the provider with your message."
    close={() => (warning = null)}
    class="w-[min(420px,calc(100vw-32px))]"
  >
    {#snippet children()}{/snippet}
    {#snippet footer()}
      <Button variant="ghost" onclick={() => (warning = null)}>Cancel</Button>
      <Button variant="destructive" onclick={() => (warning?.(), (warning = null))}>Add anyway</Button>
    {/snippet}
  </Dialog>
{/if}
