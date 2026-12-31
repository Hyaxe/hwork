import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

/** Checks, builds and publishes the version of package.json. Installed copies find it there. */
const base = path.resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const { version } = require('../package.json')
const { feed } = require('./installer.cjs')
const repo = feed.owner + '/' + feed.repo
const tag = 'v' + version

function run(file, args, options = {}) {
  const result = spawnSync(file, args, { cwd: base, encoding: 'utf8', windowsHide: true, ...options })
  if (result.error) throw result.error
  return result
}
function read(file, ...args) {
  const { status, stdout, stderr } = run(file, args)
  if (status !== 0) throw Error(stderr.trim() || file + ' failed.')
  return stdout.trim()
}
function npm(...args) {
  // The npm that runs this script, because npm.cmd needs a shell.
  const { status } = run(process.execPath, [process.env.npm_execpath, ...args], { stdio: 'inherit' })
  if (status !== 0) throw Error('npm ' + args.join(' ') + ' failed. Nothing was published.')
}

try {
  if (!process.env.npm_execpath) throw Error('Use npm run release.')
  if (read('git', 'status', '--porcelain')) throw Error('Commit or set aside your changes first.')
  const head = read('git', 'rev-parse', 'HEAD')
  const access = JSON.parse(read('gh', 'repo', 'view', repo, '--json', 'viewerPermission'))
  if (!['ADMIN', 'MAINTAIN', 'WRITE'].includes(access.viewerPermission))
    throw Error('The active gh account cannot publish in ' + repo + '. Change it with gh auth switch.')
  const main = read('gh', 'api', 'repos/' + repo + '/commits/main', '--jq', '.sha')
  if (main !== head) throw Error('Push this commit to main first, so the release matches the code.')
  if (run('gh', ['release', 'view', tag, '--repo', repo]).status === 0)
    throw Error(tag + ' is already published. Raise the version in package.json.')

  npm('test')
  npm('run', 'check')
  // Builds the interface too, and runs the smoke check on the packaged app.
  npm('run', 'installer')
  if (read('git', 'status', '--porcelain') || read('git', 'rev-parse', 'HEAD') !== head)
    throw Error('The code changed during the build. Nothing was published.')

  const output = path.join(base, 'artifacts/installer')
  const setup = path.join(output, 'hwork-setup-' + version + '.exe')
  const manifest = path.join(output, 'latest.yml')
  const text = readFileSync(manifest, 'utf8')
  const hash = createHash('sha512').update(readFileSync(setup)).digest('base64')
  if (!text.includes('version: ' + version + '\n') || !text.includes('sha512: ' + hash))
    throw Error('latest.yml does not describe this installer. Nothing was published.')

  // gh uploads to a draft and publishes at the end, so no copy sees half a release.
  const files = [setup, setup + '.blockmap', manifest]
  const options = ['--repo', repo, '--target', head, '--title', 'hwork ' + version, '--generate-notes']
  console.log(read('gh', 'release', 'create', tag, ...files, ...options))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
