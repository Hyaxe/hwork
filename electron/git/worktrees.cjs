const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const unsafe = /[\p{Cc}\p{Cf}\uFFFD]/u
const local = (file) => path.isAbsolute(file) && !/^[/\\]{2}/.test(file) && !unsafe.test(file)

function parseList(folder, raw) {
  const entries = []
  for (const record of raw.split('\0\0')) {
    if (!record) continue
    const [location, ...fields] = record.split('\0')
    if (!location.startsWith('worktree ')) throw new Error('Unexpected Git worktree list.')
    const file = path.normalize(location.slice(9))
    const value = (key) => fields.find((field) => field.startsWith(key))?.slice(key.length) || ''
    const branch = value('branch refs/heads/')
    const head = value('HEAD ')
    const bare = fields.includes('bare')
    const prunable = fields.some((field) => /^prunable( |$)/.test(field))
    const locked = fields.some((field) => /^locked( |$)/.test(field))
    const current = local(file) && path.relative(folder, file) === ''
    entries.push({
      path: file,
      branch,
      head,
      bare,
      prunable,
      locked,
      current,
      available: !current && !bare && !prunable && local(file) && !unsafe.test(branch)
    })
  }
  return entries
}

function worktrees(run, { confirm, registerProject }) {
  const list = async (folder) =>
    parseList(folder, await run(folder, ['worktree', 'list', '--porcelain', '-z']))
  async function gitPath(folder, arg) {
    const value = (await run(folder, ['rev-parse', '--path-format=absolute', arg])).replace(
      /\r?\n$/,
      ''
    )
    if (!local(value)) throw new Error('Choose a local Git checkout.')
    return fs.realpathSync.native(value)
  }

  async function add(folder, { branch, head, confirm: confirmed }) {
    if (!confirm) throw new Error('Worktree confirmation is unavailable.')
    if (
      !local(folder) ||
      path.dirname(folder) === folder ||
      typeof branch !== 'string' ||
      !branch ||
      branch.length > 160 ||
      branch.startsWith('-') ||
      branch.includes('@{') ||
      unsafe.test(branch)
    )
      throw new Error('Choose a valid branch name and local project.')
    await run(folder, ['check-ref-format', '--branch', branch])
    async function checkBase() {
      const current = (await list(folder)).find((entry) => entry.current)
      if (!current || !current.head || /^0+$/.test(current.head) || current.head !== head)
        throw new Error('A current commit is required. Refresh and try again.')
    }
    await checkBase()
    const slug = branch.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 48)
    const name = path.basename(folder).slice(0, 48) + '-' + slug + '-' + randomUUID().slice(0, 8)
    const destination = path.join(path.dirname(folder), name)
    if (
      !confirmed &&
      !(await confirm(
        'Create a Git worktree?',
        [
          'Branch: ' + branch,
          'Commit: ' + head,
          'Folder: ' + destination,
          '',
          'The new folder starts from this commit. Uncommitted changes stay here.'
        ].join('\n')
      ))
    )
      return null
    await checkBase()
    if (fs.lstatSync(destination, { throwIfNoEntry: false }))
      throw new Error('The destination already exists.')
    await run(folder, ['worktree', 'add', '-b', branch, '--', destination, head])
    return destination
  }

  async function open(folder, requested) {
    if (!confirm || !registerProject) throw new Error('Project registration is unavailable.')
    async function check() {
      const entry = (await list(folder)).find((row) => row.path === requested.path)
      if (!entry?.available || entry.head !== requested.head || entry.branch !== requested.branch)
        throw new Error('This worktree is unavailable or changed. Refresh before continuing.')
      return entry
    }
    const entry = await check()
    if (
      !(await confirm(
        'Open this worktree as a trusted project?',
        [
          entry.path,
          entry.branch || 'Detached HEAD',
          entry.head,
          '',
          'This registers the folder for hwork files, Git and new threads. Only open trusted folders.'
        ].join('\n')
      ))
    )
      return null
    await check()
    const target = fs.realpathSync.native(entry.path)
    if (
      path.relative(target, entry.path) !== '' ||
      (await gitPath(target, '--show-toplevel')) !== target ||
      (await gitPath(target, '--git-common-dir')) !== (await gitPath(folder, '--git-common-dir'))
    )
      throw new Error('The worktree does not belong to this repository.')
    await check()
    await registerProject(target)
    return target
  }
  async function remove(folder, p) {
    async function check() {
      const rows = await list(folder)
      const item = rows.find((r) => r.path === p.path)
      if (
        !item?.available ||
        item === rows[0] ||
        item.locked ||
        (p.head !== undefined && item.head !== p.head) ||
        (p.branch !== undefined && item.branch !== p.branch) ||
        path.relative(item.path, fs.realpathSync.native(item.path)) !== '' ||
        (await gitPath(item.path, '--show-toplevel')) !== item.path ||
        (await gitPath(item.path, '--git-common-dir')) !== (await gitPath(folder, '--git-common-dir'))
      )
        throw Error('This worktree is unavailable or changed.')
      if (await run(item.path, ['status', '--porcelain', '--ignored', '--untracked-files=all']))
        throw Error('The worktree contains changes or ignored files.')
      return item
    }
    const before = await check()
    if (!p.confirm && !(await confirm?.('Remove this worktree?', before.path))) return false
    const after = await check()
    if (after.head !== before.head || after.branch !== before.branch)
      throw Error('The worktree changed.')
    await run(folder, ['worktree', 'remove', '--', after.path])
    return true
  }
  return { list, add, open, remove }
}
module.exports = { worktrees }
