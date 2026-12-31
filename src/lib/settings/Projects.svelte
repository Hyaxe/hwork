<script lang="ts">
  import { onMount } from 'svelte'
  import Chevron from '@lucide/svelte/icons/chevron-down'
  import Copy from '@lucide/svelte/icons/copy'
  import Edit from '@lucide/svelte/icons/square-pen'
  import Folder from '@lucide/svelte/icons/folder'
  import FolderPlus from '@lucide/svelte/icons/folder-plus'
  import Image from '@lucide/svelte/icons/image'
  import Letters from '@lucide/svelte/icons/a-large-small'
  import Trash from '@lucide/svelte/icons/trash-2'
  import Upload from '@lucide/svelte/icons/image-up'
  import { Button, Empty, Input, Tip } from '$lib/ui'
  import { fade, flip, slide } from '$lib/ui/motion'
  import { app } from '$lib/app/app.svelte'
  import { basename, hues, projectHue } from '$lib/app/format'
  import ProjectMark from '$lib/app/ProjectMark.svelte'
  import Confirm from './Confirm.svelte'
  import { square } from './picture'
  import Section from './Section.svelte'

  let removing = $state('')
  let dropping = $state('')
  let chooser = $state<HTMLInputElement>()
  const threads = (folder: string) => app.visible().filter((row) => row.folder === folder).length
  const sorted = $derived(
    [...app.folders].sort((a, b) => app.projectName(a).localeCompare(app.projectName(b)))
  )

  onMount(() => {
    void app.loadProjects(true)
    if (app.editingProject)
      document.getElementById('project-' + app.editingProject)?.scrollIntoView({ block: 'center' })
    return () => (app.editingProject = '')
  })

  async function use(folder: string, file?: File) {
    if (!file) return
    try {
      if (!file.type.startsWith('image/')) throw Error('Choose a picture.')
      await app.editProject(folder, { picture: await square(file) })
    } catch (error) {
      app.error(error)
    }
  }
  function paste(event: ClipboardEvent) {
    const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'))
    if (!file || !app.editingProject) return
    event.preventDefault()
    void use(app.editingProject, file)
  }
</script>

<svelte:window onpaste={paste} />
<input
  bind:this={chooser}
  type="file"
  accept="image/*"
  class="hidden"
  tabindex="-1"
  aria-label="Project picture"
  onchange={(event) => {
    void use(app.editingProject, event.currentTarget.files?.[0])
    event.currentTarget.value = ''
  }}
/>

<div id="project-list">
  <Section title="Your projects" text="Folders whose threads, files and changes you work with.">
    {#snippet actions()}<Button variant="ghost" size="sm" onclick={() => app.addProject()}
        ><FolderPlus />Add project</Button
      >{/snippet}
    {#each sorted as folder (folder)}
      {const project = $derived(app.projects[folder])}
      {const name = $derived(app.projectName(folder))}
      {const open = $derived(app.editingProject === folder)}
      {const count = $derived(threads(folder))}
      <div id="project-{folder}" animate:flip transition:slide>
        <div class="group flex min-h-14 items-center gap-2 py-1.5">
          <button
            class="flex min-w-0 grow items-center gap-3 rounded-md text-left"
            aria-expanded={open}
            aria-label="Edit {name}"
            onclick={() => (app.editingProject = open ? '' : folder)}
          >
            <ProjectMark {folder} size={36} />
            <span class="min-w-0 grow">
              <span class="block truncate text-sm font-medium">{name}</span>
              <span
                class={['block truncate text-xs', project?.missing ? 'text-waiting' : 'text-muted-foreground']}
                title={folder}>{project?.missing ? 'Folder not found: ' : ''}{folder}</span
              >
            </span>
            <span class="shrink-0 text-xs text-faint tabular"
              >{count === 1 ? '1 thread' : count + ' threads'}</span
            >
            <Chevron
              class={['size-4 text-faint transition-transform duration-(--base)', !open && '-rotate-90']}
            />
          </button>
          <Tip text="New thread in {name}">
            {#snippet children({ props })}<Button
                {...props}
                variant="ghost"
                size="icon-sm"
                aria-label="New thread in {name}"
                disabled={project?.missing}
                onclick={() => app.create(folder)}><Edit /></Button
              >{/snippet}
          </Tip>
        </div>
        {#if open}
          <div transition:slide>
            <div class="flex gap-5 pt-1 pb-5">
              <button
                class={[
                  'group/picture relative size-20 shrink-0 self-start rounded-[19px]',
                  dropping === folder && 'ring-2 ring-ring'
                ]}
                aria-label="Upload a picture"
                title="Click, drop or paste a picture"
                onclick={() => chooser?.click()}
                ondragover={(event) => {
                  event.preventDefault()
                  dropping = folder
                }}
                ondragleave={() => (dropping = '')}
                ondrop={(event) => {
                  event.preventDefault()
                  dropping = ''
                  void use(folder, event.dataTransfer?.files[0])
                }}
              >
                <ProjectMark {folder} size={80} />
                <span
                  class="absolute inset-0 grid place-items-center rounded-[19px] bg-black/55 opacity-0 transition-opacity group-hover/picture:opacity-100 group-focus-visible/picture:opacity-100"
                  ><Upload class="size-5" /></span
                >
              </button>
              <div class="flex min-w-0 grow flex-col gap-4">
                <div class="flex flex-wrap gap-1.5">
                  <Button variant="secondary" size="sm" onclick={() => chooser?.click()}
                    ><Image />Upload picture</Button
                  >
                  {#if project?.icon && project.picture !== null}<Button
                      variant="ghost"
                      size="sm"
                      onclick={() => app.editProject(folder, { picture: null })}
                      ><Folder />Use the folder's icon</Button
                    >{/if}
                  {#if project?.picture || (project?.icon && project.picture === null)}<Button
                      variant="ghost"
                      size="sm"
                      onclick={() => app.editProject(folder, { picture: project.icon ? '' : null })}
                      ><Letters />Use initials</Button
                    >{/if}
                </div>
                <label class="flex max-w-sm flex-col gap-1.5 text-xs font-medium text-secondary-foreground"
                  >Name
                  <Input
                    value={project?.name ?? ''}
                    placeholder={basename(folder)}
                    maxlength={60}
                    spellcheck="false"
                    onchange={(event) => app.editProject(folder, { name: event.currentTarget.value })}
                    onkeydown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
                  />
                </label>
                {#if !project?.picture && !(project?.icon && project.picture === null)}
                  <div transition:slide>
                    <p class="mb-2 text-xs font-medium text-secondary-foreground">Color</p>
                    <div role="radiogroup" aria-label="Color" class="flex gap-2">
                      {#each hues as hue (hue)}
                        <button
                          role="radio"
                          aria-checked={(project?.hue ?? projectHue(name)) === hue}
                          aria-label="Hue {hue}"
                          class="size-6 rounded-full transition-shadow aria-checked:shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--foreground)]"
                          style:background="oklch(0.62 0.12 {hue})"
                          onclick={() => app.editProject(folder, { hue })}
                        ></button>
                      {/each}
                    </div>
                  </div>
                {/if}
                <div class="flex flex-wrap gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    class="-ml-2.5"
                    onclick={() =>
                      navigator.clipboard.writeText(folder).then(
                        () => app.toast('Copied path'),
                        (error) => app.error(error)
                      )}><Copy />Copy path</Button
                  >
                  <Button
                    variant="ghost"
                    size="sm"
                    class="text-destructive hover:text-destructive"
                    onclick={() => (removing = folder)}><Trash />Remove project</Button
                  >
                </div>
              </div>
            </div>
          </div>
        {/if}
      </div>
    {:else}
      <div in:fade class="py-6">
        <Empty icon={Folder} title="No projects yet" text="Add a folder to work on its code from hwork.">
          <Button size="sm" onclick={() => app.addProject()}>Add project</Button>
        </Empty>
      </div>
    {/each}
  </Section>
</div>

{#if removing}
  {const count = $derived(threads(removing))}
  <Confirm
    title="Remove {app.projectName(removing)}?"
    text="{count
      ? (count === 1 ? 'Its thread moves' : 'Its ' + count + ' threads move') + ' to the archive. '
      : ''}The folder and its files stay on your computer."
    action="Remove project"
    danger
    run={() => app.removeProject(removing)}
    close={() => (removing = '')}
  />
{/if}
