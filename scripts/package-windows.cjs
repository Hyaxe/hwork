const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const os = require('node:os')
const ResEdit = require('resedit')
const base = path.resolve(__dirname, '..')
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Use Windows x64.')
const out = path.join(base, 'artifacts')
const source = (file) => path.join(base, file)
const lock = require('../package-lock.json')
const pkg = require('../package.json')
fs.accessSync(source('build/index.html'))
fs.mkdirSync(out, { recursive: true })
const dir = fs.mkdtempSync(path.join(out, 'hwork-win-x64-'))
const app = path.join(dir, 'resources/app')
const exe = path.join(dir, 'hwork.exe')
const copy = (from, to, filter) =>
  fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: true, filter })
copy(
  source('node_modules/electron/dist'),
  dir,
  (file) =>
    path.basename(file) !== 'default_app.asar' &&
    (!file.endsWith('.pak') ||
      path.basename(path.dirname(file)) !== 'locales' ||
      /[\\/](en-US|es)\.pak$/.test(file))
)
/** Gives the executable the hwork icon and name, which Windows shows in the taskbar and Task Manager. */
function brand() {
  const image = ResEdit.NtExecutable.from(fs.readFileSync(path.join(dir, 'electron.exe')))
  const resources = ResEdit.NtExecutableResource.from(image)
  const icons = ResEdit.Data.IconFile.from(fs.readFileSync(source('static/hwork.ico'))).icons
  const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries)
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    group.id,
    group.lang,
    icons.map((icon) => icon.data)
  )
  const [info] = ResEdit.Resource.VersionInfo.fromEntries(resources.entries)
  const [major, minor, patch] = pkg.version.split('.').map(Number)
  info.setFileVersion(major, minor, patch, 0)
  info.setProductVersion(major, minor, patch, 0)
  for (const language of info.getAllLanguagesForStringValues())
    info.setStringValues(language, {
      ProductName: 'hwork',
      FileDescription: 'hwork',
      CompanyName: 'hwork',
      InternalName: 'hwork',
      OriginalFilename: 'hwork.exe'
    })
  info.outputToResourceEntries(resources.entries)
  resources.outputResource(image)
  fs.writeFileSync(exe, Buffer.from(image.generate()))
  fs.rmSync(path.join(dir, 'electron.exe'))
}
brand()
fs.mkdirSync(app, { recursive: true })
for (const file of [
  'build',
  'electron',
  'server',
  'static/hwork.ico',
  'H3-LICENSE.txt',
  'SHADCN-LICENSE.txt',
  'LITELLM-LICENSE.txt',
  'FONT-LICENSES.txt',
  'IRONRDP-LICENSE.txt',
  'vendor/antares/LICENSE',
  'vendor/antares/README.md'
]) {
  copy(source(file), path.join(app, file))
}
// Headers, typings and compiler inputs of native modules: thousands of files the app never opens.
const buildOnly = /(^|\/)node_modules\/(@types\/[^/]+|undici-types|nan|node-addon-api)$/
const unused = /\.(pdb|map|md|d\.[cm]?ts|c|cc|cpp|h|hpp|gyp|gypi)$/i
const extras = /^(test|tests|docs|examples?|benchmarks?|\.github)$/i
const { name, version, type, main, dependencies } = pkg
fs.writeFileSync(
  path.join(app, 'package.json'),
  JSON.stringify({ name, version, type, main, dependencies })
)
for (const [key, entry] of Object.entries(lock.packages)) {
  if (!key || entry.dev || buildOnly.test(key)) continue
  if (!/^node_modules\//.test(key) || key.includes('..') || entry.link)
    throw new Error('Unexpected package path')
  const folder = source(key)
  if (entry.optional && !fs.existsSync(folder)) continue
  copy(folder, path.join(app, key), (file) => {
    const part = path.relative(folder, file).replaceAll('\\', '/')
    if (part.split('/').includes('node_modules') || unused.test(part) || extras.test(part)) return false
    if (
      key === 'node_modules/node-pty' &&
      part.startsWith('prebuilds/') &&
      part.split('/')[1] !== 'win32-x64'
    )
      return false
    if (fs.lstatSync(file).isSymbolicLink()) throw new Error('Unexpected symbolic link')
    return true
  })
}
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hwork-package-'))
let installer = false
try {
  const result = spawnSync(exe, ['--smoke'], {
    cwd: dir,
    windowsHide: true,
    stdio: 'inherit',
    env: { ...env, HWORK_SAMPLE_DIR: profile },
    timeout: 150000
  })
  if (result.error) throw result.error
  if (result.status !== 0 || !fs.existsSync(path.join(app, 'artifacts/live-runtime.png')))
    throw new Error('Packaged smoke failed')
  fs.renameSync(path.join(app, 'artifacts'), path.join(out, path.basename(dir) + '-checks'))
  console.log('Verified Windows application:', exe)
  if (process.argv.includes('--installer')) installer = true
} finally {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
if (installer)
  require('./installer.cjs')
    .createInstaller(dir)
    .then((file) => {
      // The setup program holds the same files.
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      console.log('Windows installer:', file)
    })
    .catch((error) => {
      console.error(error)
      process.exitCode = 1
    })
