import adapter from '@sveltejs/adapter-static'
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte'

export default {
  preprocess: vitePreprocess(),
  kit: { adapter: adapter(), router: { type: 'hash' }, alias: { common: 'vendor/antares/src/common' } }
}
