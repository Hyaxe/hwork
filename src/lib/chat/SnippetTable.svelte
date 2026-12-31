<script lang="ts">
  import type { Sheet } from './snippet'

  let { sheet, label }: { sheet: Sheet; label: string } = $props()

  /** Attached rows are plain text, so a column's kind is read from what it holds. */
  const kinds = $derived(
    sheet.columns.map((_, c) => {
      const seen = sheet.rows.map((row) => row[c]).filter((value) => value && value !== 'NULL')
      if (!seen.length) return 'text'
      if (seen.every((value) => /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(value))) return 'number'
      if (seen.every((value) => /^\d{4}-\d\d-\d\d([T ]\d\d:\d\d|$)/.test(value))) return 'date'
      return 'text'
    })
  )
  const tones: Record<string, string> = {
    number: 'text-right text-value-number tabular',
    date: 'text-value-date tabular'
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  role="region"
  aria-label={label}
  tabindex="0"
  class="max-h-[calc(min(86dvh,860px)-160px)] overflow-auto rounded-lg border bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring"
>
  <!-- Separate borders, because collapsed ones scroll away from sticky cells. -->
  <table class="w-full border-separate border-spacing-0 font-mono text-xs whitespace-nowrap">
    <thead>
      <tr>
        <th
          class="sticky top-0 left-0 z-20 h-[34px] border-r border-b bg-background px-2.5 text-right font-normal text-faint"
          >#</th
        >
        {#each sheet.columns as column, c (c)}
          <th
            scope="col"
            class={[
              'sticky top-0 z-10 h-[34px] border-b bg-background px-2.5 font-medium text-foreground',
              kinds[c] === 'number' ? 'text-right' : 'text-left'
            ]}>{column}</th
          >
        {/each}
      </tr>
    </thead>
    <tbody>
      {#each sheet.rows as row, r (r)}
        <tr class="group/row">
          <td
            class="sticky left-0 z-10 h-7 border-r bg-background px-2.5 text-right text-faint select-none tabular"
            >{r + 1}</td
          >
          {#each row as value, c (c)}
            <td
              title={value.length > 40 ? value : undefined}
              class={[
                'h-7 max-w-[340px] truncate px-2.5 select-text group-hover/row:bg-muted',
                kinds[c] === 'number' && 'text-right',
                value === 'NULL' ? 'text-faint' : (tones[kinds[c]] ?? 'text-value-text')
              ]}>{value}</td
            >
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
</div>
