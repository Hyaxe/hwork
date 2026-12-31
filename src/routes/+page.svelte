<script lang="ts">
  import '../app.css'
  import { browser } from '$app/environment'
  import Shell from '$lib/app/Shell.svelte'
</script>

{#if browser}<Shell />{/if}
