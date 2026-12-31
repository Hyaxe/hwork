<script lang="ts">
  import File from '@lucide/svelte/icons/file'
  import Code from '@lucide/svelte/icons/file-code-2'
  import Text from '@lucide/svelte/icons/file-text'
  import Json from '@lucide/svelte/icons/file-braces'
  import Image from '@lucide/svelte/icons/file-image'
  import Data from '@lucide/svelte/icons/database'
  import Terminal from '@lucide/svelte/icons/file-terminal'
  import { languageOf } from '$lib/code/highlight'
  let { name }: { name: string } = $props()
  const Icon = $derived.by(() => {
    if (/\.(png|jpe?g|gif|webp|avif|ico|svg|bmp)$/i.test(name)) return Image
    const language = languageOf(name)
    if (!language) return /\.(txt|log|csv)$|^(license|readme)/i.test(name) ? Text : File
    if (language === 'markdown') return Text
    if (['json', 'jsonc', 'yaml', 'toml', 'ini'].includes(language)) return Json
    if (['shellscript', 'powershell', 'bat'].includes(language)) return Terminal
    return language === 'sql' ? Data : Code
  })
</script>

<Icon class="size-4 text-faint" />
