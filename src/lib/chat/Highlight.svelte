<script lang="ts">
  import { escape, highlighted, highlightHtml, lineHtml } from '$lib/code/highlight'
  import { marks, type Tone } from '$lib/terminal/tint'
  import { guess } from './snippet'

  let {
    code,
    lang = '',
    live = false,
    inline = false,
    terminal = false
  }: {
    code: string
    lang?: string
    /** The code is still arriving. */
    live?: boolean
    /** Render without a block of its own, inside text that already has one. */
    inline?: boolean
    /** Colour the text like the terminals do. */
    terminal?: boolean
  } = $props()

  const tones: Record<Tone, string> = {
    bad: 'text-(--term-red)',
    warn: 'text-(--term-yellow)',
    good: 'text-(--term-green)',
    info: 'text-(--term-cyan)',
    number: 'text-(--term-magenta)',
    link: 'text-(--term-blue) underline underline-offset-2'
  }
  const name = $derived(terminal ? '' : lang || (live ? '' : (guess(code) ?? '')))
  const coloured = $derived.by(() => {
    if (!terminal) return ''
    let html = ''
    let at = 0
    for (const { from, to, tone } of marks(code)) {
      html += escape(code.slice(at, from))
      html += `<span class="${tones[tone]}">${escape(code.slice(from, to))}</span>`
      at = to
    }
    return html + escape(code.slice(at))
  })
  let done = $state.raw({ code: '', html: '' })
  /** While code streams in, the coloured start stays and only the newest characters are plain. */
  const html = $derived.by(() => {
    if (terminal) return coloured
    const known = highlighted(code, name)
    if (known) return known.map((line) => lineHtml(line)).join('\n')
    return done.code && code.startsWith(done.code)
      ? done.html + escape(code.slice(done.code.length))
      : escape(code)
  })

  let running = false
  let again = false
  let gone = false
  async function run() {
    if (running) return void (again = true)
    running = true
    do {
      again = false
      const source = code
      const partial = live
      const value = await highlightHtml(source, name, undefined, !partial).catch(() => '')
      if (gone) return
      if (value) done = { code: source, html: value }
      // Long replies stay cheap: at most a few passes each second.
      if (partial) await new Promise((resolve) => setTimeout(resolve, 150))
    } while (again && !gone)
    running = false
  }
  $effect(() => {
    void code
    void live
    if (name && !(live && code.length > 20_000)) void run()
  })
  $effect(() => () => {
    gone = true
  })
</script>

{#if inline}{@html html}{:else}<pre class="m-0"><code>{@html html}</code></pre>{/if}
