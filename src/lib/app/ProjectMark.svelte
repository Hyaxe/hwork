<script lang="ts">
  import Scratch from '@lucide/svelte/icons/square-dashed'
  import { app } from './app.svelte'
  import { initials, projectHue } from './format'

  let { folder, size = 16 }: { folder: string; size?: number } = $props()
  const project = $derived(app.projects[folder])
  const name = $derived(app.projectName(folder))
  const hue = $derived(project?.hue ?? projectHue(name))
  const picture = $derived(project?.picture ?? project?.icon)
  const radius = $derived(Math.max(4, Math.round(size * 0.24)))
</script>

{#if !folder}
  <Scratch {size} class="text-faint" style="width:{size}px;height:{size}px" />
{:else if picture}
  <img
    src={picture}
    alt=""
    draggable="false"
    class="shrink-0 object-cover"
    style:width="{size}px"
    style:height="{size}px"
    style:border-radius="{radius}px"
  />
{:else}
  <span
    data-mark
    class="grid shrink-0 place-items-center font-semibold tracking-tight"
    style:width="{size}px"
    style:height="{size}px"
    style:border-radius="{radius}px"
    style:font-size="{Math.max(7, size * (size > 24 ? 0.38 : 0.5))}px"
    style:line-height="1"
    style:color="oklch(0.82 0.09 {hue})"
    style:background="oklch(0.36 0.055 {hue})"
    aria-hidden="true">{initials(name)}</span
  >
{/if}
