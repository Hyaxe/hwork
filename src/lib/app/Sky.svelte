<script lang="ts">
  import { fade } from '$lib/ui/motion'
  import { app } from './app.svelte'
  import { sky } from './sky'
</script>

<!-- Dimmed towards the middle, where the text is. -->
<canvas
  in:fade={{ duration: 600 }}
  {@attach sky(() => !!app.settingsPage)}
  aria-hidden="true"
  class="pointer-events-none absolute inset-x-0 top-11 h-[calc(100%-2.75rem)] w-full mask-[radial-gradient(48%_38%_at_50%_42%,rgb(0_0_0/25%),black)]"
></canvas>
