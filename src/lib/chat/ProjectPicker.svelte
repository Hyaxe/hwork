<script lang="ts">
  import Search from '@lucide/svelte/icons/search'
  import Check from '@lucide/svelte/icons/check'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Plus from '@lucide/svelte/icons/plus'
  import { Popover } from '$lib/ui'
  import { fade } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { basename } from '$lib/app/format'
  import ProjectMark from '$lib/app/ProjectMark.svelte'

  const id = $props.id()
  let open = $state(false)
  let query = $state('')
  /** Position in the matches. The one after the last is "No project", and -1 is nothing. */
  let index = $state(0)
  let list = $state<HTMLElement>()

  const thread = $derived(app.thread!)
  const label = $derived(thread.folder ? app.projectName(thread.folder) : 'No project')
  const projects = $derived(
    app.folders.map((folder) => {
      const name = app.projectName(folder)
      return {
        folder,
        name,
        parent: basename(folder.replace(/[/\\]+[^/\\]+[/\\]*$/, '')),
        twin: app.folders.some(
          (f) => f !== folder && app.projectName(f).toLowerCase() === name.toLowerCase()
        )
      }
    })
  )
  /** Names that start with the text come first, then other names, then folders that only match by path. */
  const matches = $derived.by(() => {
    const text = query.trim().toLowerCase()
    const words = text.split(/\s+/)
    return projects
      .filter((p) => words.every((w) => (p.name + ' ' + p.folder).toLowerCase().includes(w)))
      .map((p) => {
        const name = p.name.toLowerCase()
        return {
          ...p,
          rank: name.startsWith(text) ? 0 : words.every((w) => name.includes(w)) ? 1 : 2
        }
      })
      .sort((a, b) => a.rank - b.rank)
  })

  function pick(folder: string) {
    open = false
    if (folder !== thread.folder) void app.create(folder)
  }
  function keydown(event: KeyboardEvent) {
    if (event.isComposing) return
    const total = matches.length + 1
    if (event.key === 'ArrowDown') index = (index + 1) % total
    else if (event.key === 'ArrowUp') index = index > 0 ? index - 1 : total - 1
    else if (event.key === 'Enter') {
      if (index >= 0) pick(matches[index]?.folder ?? '')
    } else return
    event.preventDefault()
    if (index < matches.length) list?.children[index]?.scrollIntoView({ block: 'nearest' })
  }
</script>

<Popover.Root
  bind:open
  onOpenChange={(value) => {
    if (!value) return
    query = ''
    const at = app.folders.indexOf(thread.folder)
    index = at < 0 ? app.folders.length : at
  }}
>
  <Popover.Trigger
    class="flex h-6 min-w-0 items-center gap-1.5 rounded-md px-1.5 outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground"
    aria-label="Project: {label}"
    title={thread.folder}
  >
    <ProjectMark folder={thread.folder} size={14} /><span class="truncate">{label}</span><Chevron
      class="size-3 text-faint"
    />
  </Popover.Trigger>
  <Popover.Content
    align="start"
    class="w-72 overflow-hidden p-0"
    onCloseAutoFocus={(event) => {
      event.preventDefault()
      document.querySelector<HTMLElement>('[data-composer]')?.focus()
    }}
  >
    {#if projects.length}
      <label class="flex h-10 items-center gap-2 border-b px-3">
        <Search class="size-4 shrink-0 text-faint" />
        <!-- svelte-ignore a11y_autofocus -->
        <input
          autofocus
          bind:value={query}
          role="combobox"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls="{id}-list"
          aria-activedescendant={index < 0 ? undefined : `${id}-${index}`}
          aria-label="Search projects"
          placeholder="Search projects"
          spellcheck="false"
          autocomplete="off"
          class="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-faint"
          oninput={() => {
            index = matches.length ? 0 : -1
            list?.scrollTo({ top: 0 })
          }}
          onkeydown={keydown}
        />
      </label>
    {/if}
    <div id="{id}-list" role="listbox" aria-label="Projects">
      {#if projects.length}
        <!-- The height follows the full list, so the menu stays in place while filtering. -->
        <div
          bind:this={list}
          role="presentation"
          class="max-h-64 overflow-y-auto border-b p-1"
          style:height="calc(var(--spacing) * {projects.length * 8 + 2} + 1px)"
          {@attach (node) => {
            node.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest' })
          }}
        >
          {#each matches as project, i (project.folder)}
            <button
              id="{id}-{i}"
              role="option"
              tabindex="-1"
              aria-selected={i === index}
              data-current={project.folder === thread.folder || undefined}
              title={project.folder}
              class={[
                'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm',
                i === index ? 'bg-accent text-foreground' : 'text-secondary-foreground'
              ]}
              onpointermove={() => (index = i)}
              onclick={() => pick(project.folder)}
            >
              <ProjectMark folder={project.folder} /><span class="truncate">{project.name}</span>
              {#if project.twin || project.rank === 2}<span
                  class="max-w-1/2 shrink-0 truncate text-xs text-faint">{project.parent}</span
                >{/if}
              {#if project.folder === thread.folder}<Check
                  class="ml-auto size-4 shrink-0 text-muted-foreground"
                />{/if}
            </button>
          {:else}
            <p in:fade class="truncate px-2 py-1.5 text-sm text-muted-foreground">
              No project matches “{query.trim()}”.
            </p>
          {/each}
        </div>
      {/if}
      <div role="presentation" class="px-1 pt-1">
        <button
          id="{id}-{matches.length}"
          role="option"
          aria-selected={index === matches.length}
          class={[
            'flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:bg-accent',
            index === matches.length ? 'bg-accent text-foreground' : 'text-secondary-foreground'
          ]}
          onpointermove={() => (index = matches.length)}
          onclick={() => pick('')}
          ><ProjectMark folder="" />No project{#if !thread.folder}<Check
              class="ml-auto size-4 text-muted-foreground"
            />{/if}</button
        >
      </div>
    </div>
    <div class="px-1 pb-1">
      <button
        class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm text-secondary-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
        onclick={() => {
          open = false
          void app.addProject(thread.folder ? undefined : thread.id)
        }}><Plus class="size-4 text-muted-foreground" />Open a folder</button
      >
    </div>
  </Popover.Content>
</Popover.Root>
