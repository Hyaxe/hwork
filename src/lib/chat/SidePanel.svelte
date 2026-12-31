<script lang="ts">
  import Diff from '@lucide/svelte/icons/file-diff'
  import Files from '@lucide/svelte/icons/files'
  import Terminal from '@lucide/svelte/icons/terminal'
  import Plug from '@lucide/svelte/icons/plug'
  import Learn from '@lucide/svelte/icons/graduation-cap'
  import X from '@lucide/svelte/icons/x'
  import Folder from '@lucide/svelte/icons/folder-open'
  import { Button, Empty, Tip } from '$lib/ui'
  import Lazy from '$lib/app/Lazy.svelte'
  import Resize from '$lib/app/Resize.svelte'
  import { glide, panel } from '$lib/ui/motion'
  import { preferences } from '$lib/settings/preferences.svelte'
  import { app, type PanelTab } from '$lib/app/app.svelte'
  import ResourceAccess from './ResourceAccess.svelte'
  import TutorPanel from './TutorPanel.svelte'

  const all: { id: PanelTab; label: string; icon: typeof Diff }[] = [
    { id: 'changes', label: 'Changes', icon: Diff },
    { id: 'files', label: 'Files', icon: Files },
    { id: 'terminal', label: 'Terminal', icon: Terminal },
    { id: 'resources', label: 'Access', icon: Plug },
    { id: 'tutor', label: 'Tutor', icon: Learn }
  ]
  /** The tutor is there for threads that learn, and for those that already have one. */
  const tabs = $derived(
    all.filter(
      (tab) => tab.id !== 'tutor' || app.thread?.learn || app.thread?.tutor || app.panelTab === 'tutor'
    )
  )
  const folder = $derived(app.thread?.folder ?? '')
  let wide = $state(window.innerWidth)
</script>

<svelte:window bind:innerWidth={wide} />

<aside
  transition:panel={{ side: 'right' }}
  class={[
    'relative flex shrink-0 flex-col border-l bg-background',
    wide < 1100 && 'absolute! inset-y-0 right-0 z-20 shadow-[-24px_0_48px_-24px_rgb(0_0_0/70%)]'
  ]}
  style:width="{Math.min(app.panelWidth, wide - 360)}px"
  aria-label="Thread panel"
>
  <Resize
    bind:width={app.panelWidth}
    min={340}
    max={900}
    side="left"
    label="Panel width"
    done={() => app.remember()}
  />
  <header class="flex h-11 shrink-0 items-center border-b px-2">
    <div class="@container min-w-0 grow">
      <div class="flex items-center gap-0.5" {@attach glide('[aria-pressed=true]', 'bg-selected')}>
        {#each tabs as tab (tab.id)}
          <Tip text={tab.label} keys={tab.id === 'tutor' ? undefined : preferences.keys(tab.id)}>
            {#snippet children({ props })}
              <button
                {...props}
                class={[
                  'flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                  app.panelTab === tab.id
                    ? 'text-foreground'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                ]}
                aria-label={tab.label}
                aria-pressed={app.panelTab === tab.id}
                onclick={() => {
                  app.showPanel(tab.id)
                }}
                ><tab.icon class="size-3.5" /><span
                  class={[
                    'hidden',
                    app.panelTab === tab.id ? '@min-[190px]:inline' : '@min-[340px]:inline'
                  ]}>{tab.label}</span
                ></button
              >
            {/snippet}
          </Tip>
        {/each}
      </div>
    </div>
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Close panel"
      onclick={() => app.togglePanel(app.panelTab!)}><X /></Button
    >
  </header>
  {#key app.panelTab}
    <div class="arrive flex min-h-0 grow flex-col">
      {#if app.panelTab === 'resources'}<ResourceAccess />
      {:else if app.panelTab === 'tutor'}<TutorPanel />
      {:else if !folder}
        <Empty
          icon={Folder}
          title="This thread has no project"
          text="Open a folder to see its files, changes and terminal here."
        >
          <Button
            size="sm"
            onclick={() => app.addProject(app.thread?.history.length ? undefined : app.thread?.id)}
            >Open a folder</Button
          >
        </Empty>
      {:else}
        {#key folder}
          {#if app.panelTab === 'changes'}<Lazy
              load={() => import('$lib/git/ChangesPanel.svelte')}
              {folder}
              thread={app.selected}
            />
          {:else if app.panelTab === 'files'}<Lazy
              load={() => import('$lib/files/FilesPanel.svelte')}
              {folder}
            />
          {:else if app.panelTab === 'terminal'}<Lazy
              load={() => import('$lib/terminal/TerminalPanel.svelte')}
              {folder}
            />{/if}
        {/key}
      {/if}
    </div>
  {/key}
</aside>
