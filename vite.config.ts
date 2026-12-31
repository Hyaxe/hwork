import { sveltekit } from '@sveltejs/kit/vite'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Prebundle lazy editor, terminal and highlighter imports before the first screen opens.
// Only include the languages and icons the application uses.
function browserDependencies() {
  const deps = new Set([
    'bits-ui',
    'ciaplu',
    'clsx',
    'codemirror',
    'dompurify',
    'json2php',
    'marked',
    'tailwind-merge',
    'tailwind-variants',
    '@lezer/highlight',
    '@tanstack/svelte-virtual'
  ])
  for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!/\.(?:svelte|ts|js)$/.test(file)) continue
    const source = readFileSync(join('src', file), 'utf8')
    for (const [, id] of source.matchAll(
      /['"]((?:@codemirror|@xterm|shiki|@lucide\/svelte\/icons)\/[\w./-]+)['"]/g
    )) {
      if (!id.endsWith('.css')) deps.add(id)
    }
  }
  return [...deps].sort()
}

export default defineConfig(({ command }) => ({
  server: {
    host: '127.0.0.1',
    cors: false,
    // Every dev server writes these again when it starts, which reloaded the pages of the others.
    watch: { ignored: ['**/.svelte-kit/generated/**'] }
  },
  optimizeDeps: { include: command === 'serve' ? browserDependencies() : [] },
  // The content policy allows fonts from this origin only, so small subsets must stay files.
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined) },
  plugins: [tailwindcss(), sveltekit()]
}))
