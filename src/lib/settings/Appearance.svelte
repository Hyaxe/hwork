<script lang="ts">
  import { Button, Select } from '$lib/ui'
  import Markdown from '$lib/chat/Markdown.svelte'
  import { codeFonts, densities, preferences, ranges, uiFonts, type Values } from './preferences.svelte'
  import Row from './Row.svelte'
  import Section from './Section.svelte'
  import Segments from './Segments.svelte'
  import Stepper from './Stepper.svelte'

  const values = $derived(preferences.values)
  /** An installed font changes the width of a sample drawn over two different fallbacks. */
  const canvas = document.createElement('canvas').getContext('2d')!
  function installed(name: string) {
    return ['monospace', 'serif'].some((fallback) => {
      canvas.font = '40px ' + fallback
      const plain = canvas.measureText('mmWWii10').width
      canvas.font = `40px '${name}', ` + fallback
      return canvas.measureText('mmWWii10').width !== plain
    })
  }
  const available = (fonts: typeof uiFonts, current: string, bundled = '') =>
    Object.entries(fonts)
      .filter(([value, font]) => value === current || value === bundled || installed(font.label))
      .map(([value, font]) => ({ value, label: font.label }))
  const sample = [
    'The retry waited for every request, even the ones that had already failed. I moved the check before the delay in `retry.ts`:',
    '```ts\nexport async function retry(run: () => Promise<void>, limit = 3) {\n  for (let attempt = 1; ; attempt++) {\n    if (attempt > limit) return // 0O 1lI\n    await run()\n  }\n}\n```'
  ].join('\n\n')
</script>

<div
  class="mb-8 overflow-hidden rounded-lg border bg-background"
  aria-label="Sample conversation"
  role="img"
>
  <div class="mx-auto max-w-(--chat-width) px-5 pt-4 pb-5" inert>
    <div class="mb-4 flex justify-end">
      <p
        class="max-w-[85%] rounded-xl bg-(--bubble) px-3.5 py-2 text-(length:--chat-size) leading-[1.55]"
      >
        Why does the retry take so long?
      </p>
    </div>
    <Markdown text={sample} />
  </div>
</div>

<Section title="Text">
  {#snippet actions()}
    {#if preferences.lookChanged}<Button
        variant="ghost"
        size="sm"
        onclick={() => preferences.resetLook()}>Reset appearance</Button
      >{/if}
  {/snippet}
  <Row id="ui-size" label="Interface size"
    ><Stepper
      label="Interface size"
      value={values.uiSize}
      range={ranges.uiSize}
      change={(uiSize) => preferences.set({ uiSize })}
    /></Row
  >
  <Row id="chat-size" label="Chat size"
    ><Stepper
      label="Chat size"
      value={values.chatSize}
      range={ranges.chatSize}
      change={(chatSize) => preferences.set({ chatSize })}
    /></Row
  >
  <Row id="code-size" label="Code size" hint="Files, diffs, queries and code in chat."
    ><Stepper
      label="Code size"
      value={values.codeSize}
      range={ranges.codeSize}
      change={(codeSize) => preferences.set({ codeSize })}
    /></Row
  >
  <Row id="ui-font" label="Interface font"
    ><Select
      aria-label="Interface font"
      class="w-48"
      value={values.uiFont}
      onChange={(value) => preferences.set({ uiFont: String(value) })}
      options={available(uiFonts, values.uiFont, 'geist')}
    /></Row
  >
  <Row id="code-font" label="Code font" hint="JetBrains Mono, and the fonts installed on this computer."
    ><Select
      aria-label="Code font"
      class="w-48"
      value={values.codeFont}
      onChange={(value) => preferences.set({ codeFont: String(value) })}
      options={available(codeFonts, values.codeFont, 'jetbrains')}
    /></Row
  >
</Section>

<Section title="Layout">
  <Row id="chat-width" label="Chat width" hint="The widest a conversation gets."
    ><Stepper
      label="Chat width"
      value={values.chatWidth}
      range={ranges.chatWidth}
      change={(chatWidth) => preferences.set({ chatWidth })}
    /></Row
  >
  <Row id="density" label="Density">
    <Segments
      label="Density"
      value={values.density}
      choose={(density) => preferences.set({ density })}
      options={(Object.keys(densities) as Values['density'][]).map((value) => ({
        value,
        label: value[0].toUpperCase() + value.slice(1)
      }))}
    />
  </Row>
</Section>
