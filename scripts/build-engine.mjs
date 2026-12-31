import { build } from 'esbuild'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'electron/databases/engine')
const vendor = join(root, 'vendor/antares/src')
const out = join(root, 'electron/databases/engine/dist')
const shims = join(source, 'shims.ts')

/** Drivers stay in node_modules: some are native and each is loaded at its first use. */
const plugin = {
  name: 'antares',
  setup({ onResolve }) {
    onResolve({ filter: /^(electron|electron-log\/(main|node))$/ }, () => ({ path: shims }))
    onResolve({ filter: /misc\/(ipcLogger|validateSender|readPicked)$/ }, () => ({ path: shims }))
    onResolve({ filter: /^\.\.\/.*\/node_modules\// }, ({ path }) => ({
      path: join(root, path.slice(path.indexOf('node_modules/')))
    }))
    onResolve({ filter: /^[^./]/ }, ({ path, kind }) => {
      if (kind === 'entry-point' || /^(common|src)\//.test(path) || /^[a-z]:/i.test(path)) return
      return { path, external: true }
    })
  }
}

const newest = (folder) =>
  Math.max(
    ...readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile() && !file.parentPath.startsWith(out))
      .map((file) => statSync(join(file.parentPath, file.name)).mtimeMs)
  )

/** Bundles the vendored engines. Skips the work when nothing changed. */
export async function buildEngine({ force = false } = {}) {
  const target = join(out, 'host.cjs')
  if (!force && existsSync(target)) {
    const built = statSync(target).mtimeMs
    if (
      [source, vendor].every((folder) => newest(folder) < built) &&
      statSync(fileURLToPath(import.meta.url)).mtimeMs < built
    )
      return false
  }
  await build({
    entryPoints: {
      host: join(source, 'host.ts'),
      exporter: join(vendor, 'main/workers/exporter.ts'),
      importer: join(vendor, 'main/workers/importer.ts'),
      copier: join(vendor, 'main/workers/copier.ts')
    },
    outdir: out,
    outExtension: { '.js': '.cjs' },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    logLevel: 'warning',
    alias: { common: join(vendor, 'common'), src: vendor },
    define: { 'import.meta.url': 'importMetaUrl' },
    banner: { js: "const importMetaUrl = require('node:url').pathToFileURL(__filename).href" },
    // Antares is written for class fields that do not reset what the base constructor assigned.
    tsconfigRaw: { compilerOptions: { useDefineForClassFields: false } },
    plugins: [plugin]
  })
  return true
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  console.log(
    (await buildEngine({ force: process.argv.includes('--force') }))
      ? 'Built database engine'
      : 'Database engine is current'
  )
