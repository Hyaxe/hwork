<script lang="ts">
  let { keys }: { keys: string } = $props()
</script>

{#if keys}<kbd
  class="inline-grid h-[18px] min-w-[18px] place-items-center rounded-[5px] bg-muted px-1 font-sans text-2xs leading-none whitespace-nowrap text-muted-foreground tabular shadow-lit in-[[role=menu]]:h-auto in-[[role=menu]]:bg-transparent in-[[role=menu]]:px-0 in-[[role=menu]]:text-faint in-[[role=menu]]:shadow-none"
  >{keys}</kbd
>{/if}
