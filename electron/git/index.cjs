const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { worktrees } = require('./worktrees.cjs')

function requireValue(condition, reason) {
  if (!condition) throw new Error(reason)
}

function field(value, name, max = 140) {
  requireValue(
    typeof value === 'string' && value.trim() && value.length <= max && !/[\x00-\x1f\x7f]/.test(value),
    'Invalid ' + name
  )
  return value.trim()
}

function executable() {
  const name = process.platform === 'win32' ? 'git.exe' : 'git'
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue
    const candidate = path.join(dir, name)
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error('Install Git and restart hwork.')
}

function run(folder, args, options = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/^(GIT_(?!CONFIG_GLOBAL$|CONFIG_NOSYSTEM$)|SSH_ASKPASS|GCM_|EMAIL$)/i.test(k)
    )
  )
  Object.assign(env, {
    LC_ALL: 'C',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: 'ssh:https',
    GCM_INTERACTIVE: 'never',
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes',
    ...options.env
  })
  const command = [
    '--no-pager',
    '-c',
    'color.ui=false',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'diff.submodule=short',
    ...args
  ]
  return new Promise((resolve, reject) => {
    const child = execFile(
      executable(),
      command,
      {
        cwd: folder,
        env,
        timeout: options.network ? 90000 : 25000,
        maxBuffer: options.limit || 4194304,
        windowsHide: true,
        encoding: 'utf8'
      },
      (error, stdout, stderr) => {
        if (!error || options.allow?.includes(error.code)) return resolve(stdout)
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
          return reject(
            new Error('Git output is too large to display. Narrow the change in your terminal.')
          )
        if (error.killed)
          return reject(new Error('Git timed out. Check the repository before retrying.'))
        if (options.network)
          return reject(
            new Error(
              'Git transfer failed. Check the remote, branch, credentials and host trust in your terminal.'
            )
          )
        const reason = stderr.trim().split('\n').slice(0, 4).join('\n').slice(0, 600)
        reject(
          new Error(
            reason && !/https?:|token|password|credential|authorization/i.test(reason)
              ? reason
              : 'Git could not complete this action. Check the repository in your terminal.'
          )
        )
      }
    )
    child.stdin.on('error', () => {})
    child.stdin.end(options.input || '')
  })
}

function parseStatus(raw) {
  const info = {
    repository: true,
    branch: '',
    upstream: '',
    ahead: 0,
    behind: 0,
    head: '',
    changes: []
  }
  const rows = raw.split('\0')
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row) continue
    if (row.startsWith('# branch.head ')) info.branch = row.slice(14)
    else if (row.startsWith('# branch.oid ')) info.head = row.slice(13)
    else if (row.startsWith('# branch.upstream ')) info.upstream = row.slice(18)
    else if (row.startsWith('# branch.ab ')) {
      const [, , ahead, behind] = row.split(' ')
      info.ahead = Number(ahead)
      info.behind = Math.abs(Number(behind))
    } else if (row.startsWith('? ')) info.changes.push({ path: row.slice(2), index: '.', work: '?' })
    else if (['1', '2', 'u'].includes(row[0])) {
      const name = row.split(' ').slice({ 1: 8, 2: 9, u: 10 }[row[0]]).join(' ')
      info.changes.push({
        path: name,
        index: row[2],
        work: row[3],
        conflict: row[0] === 'u',
        oldPath: row[0] === '2' ? rows[++i] : undefined
      })
    }
  }
  // A staged deletion whose file exists again arrives as two records for one path.
  const tracked = new Map(info.changes.filter((c) => c.work !== '?').map((c) => [c.path, c]))
  info.changes = info.changes.filter((c) => {
    const other = c.work === '?' && tracked.get(c.path)
    if (!other || other.work !== '.') return true
    other.work = '?'
    return false
  })
  return info
}

function status(folder) {
  return run(
    folder,
    ['status', '--porcelain=v2', '--branch', '--ahead-behind', '-z', '--untracked-files=all'],
    { limit: 16777216 }
  ).then(parseStatus)
}

function parseRemote(raw) {
  const urls = raw.trim().split('\n')
  requireValue(
    urls.length === 1 && !/[\x00-\x20\\?#]/.test(urls[0]),
    'Choose a single HTTPS or SSH remote without embedded credentials.'
  )
  const scp = /^([a-zA-Z0-9._-]+@)?([a-zA-Z0-9.-]+):([^/:].*)$/.exec(urls[0])
  requireValue(scp || /^(https|ssh):\/\//.test(urls[0]), 'Use an HTTPS or SSH remote.')
  const value = scp ? 'ssh://' + (scp[1] || '') + scp[2] + '/' + scp[3] : urls[0]
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('Unsupported remote address.')
  }
  const ssh = url.protocol === 'ssh:'
  requireValue(
    (ssh || url.protocol === 'https:') &&
      !url.password &&
      (!url.username || ssh) &&
      !!url.host &&
      url.pathname.length > 1,
    'Use HTTPS without embedded credentials, or SSH.'
  )
  return { host: url.host, kind: ssh ? 'ssh' : 'https', destination: url.host + url.pathname }
}

function authentication(remoteInfo, account) {
  const args = [
    '-c',
    'http.extraHeader=',
    '-c',
    'http.followRedirects=false',
    '-c',
    'push.followTags=false'
  ]
  const env = {}
  if (account) {
    requireValue(
      account.kind === remoteInfo.kind && account.host === remoteInfo.host,
      'Select a matching account for this host and protocol.'
    )
    if (account.kind === 'https') {
      args.push(
        '-c',
        'credential.username=' + account.login,
        '-c',
        'credential.https://' + remoteInfo.destination + '.username=' + account.login
      )
    } else {
      const key = account.key.replaceAll('\\', '/')
      requireValue(!/['\r\n%]/.test(key), 'Select an SSH key with a supported file path.')
      env.GIT_SSH_COMMAND =
        "ssh -F none -o StrictHostKeyChecking=yes -o BatchMode=yes -o IdentitiesOnly=yes -i '" +
        key +
        "'"
    }
  }
  return { args, env }
}
async function transfer(folder, action, p, account) {
  const remote = field(p.remote, 'remote')
  requireValue(/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(remote), 'Unsupported remote name.')
  const remoteInfo = parseRemote(
    await run(folder, ['remote', 'get-url', ...(action === 'push' ? ['--push'] : []), '--all', remote])
  )
  requireValue(
    remoteInfo.destination === p.destination && remoteInfo.kind === p.kind,
    'The remote changed. Refresh before continuing.'
  )
  const info = await status(folder)
  requireValue(
    p.head === info.head && p.branch === info.branch,
    'The branch changed. Refresh before continuing.'
  )
  const { args, env } = authentication(remoteInfo, account)
  if (action !== 'fetch') {
    requireValue(
      info.branch && info.branch !== '(detached)' && info.head !== '(initial)',
      'Choose a local branch with a commit.'
    )
    if (action === 'push') requireValue(p.confirm === true, 'Confirm the push first.')
  }
  const commands = {
    fetch: ['fetch', '--no-recurse-submodules', remote],
    pull: [
      'pull',
      '--ff-only',
      '--no-rebase',
      '--no-recurse-submodules',
      remote,
      'refs/heads/' + info.branch
    ],
    push: [
      'push',
      '--no-follow-tags',
      ...(p.track === true ? ['--set-upstream'] : []),
      '--recurse-submodules=no',
      remote,
      'HEAD:refs/heads/' + info.branch
    ]
  }
  await run(folder, [...args, ...commands[action]], { env, network: true })
}

function createGit(root, options = {}) {
  const { context, stats, change } = require('./changes.cjs')
  const confirm = options.ui?.confirm
    ? (title, detail) => options.ui.confirm({ title, detail, confirm: 'Continue' })
    : options.confirm
  const trees = worktrees(run, { ...options, confirm })
  const file = path.join(root, 'git-profiles.json')
  const settings = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : { profiles: [], choices: {} }
  function persist() {
    fs.mkdirSync(root, { recursive: true })
    const temp = file + '.' + randomUUID()
    fs.writeFileSync(temp, JSON.stringify(settings), { mode: 0o600 })
    fs.renameSync(temp, file)
  }
  const busy = new Set()
  const counts = new Map()
  const find = (id, type) => settings.profiles.find((a) => a.id === id && a.type === type)
  const publicProfiles = () => settings.profiles.map(({ key, ...data }) => data)
  /** Adds or edits a profile without selecting it. Returns its id, or false when the key picker is cancelled. */
  async function saveProfile(p) {
    const profile = { id: randomUUID(), label: field(p.label, 'label', 60), type: p.type }
    if (p.type === 'author') {
      profile.name = field(p.name, 'name')
      profile.email = field(p.email, 'email')
      requireValue(
        !/[<>]/.test(profile.name) && /^[^\s<>@]+@[^\s<>@]+$/.test(profile.email),
        'Enter a name and email address.'
      )
    } else {
      requireValue(
        p.type === 'account' && ['https', 'ssh'].includes(p.kind),
        'Choose an authentication method.'
      )
      profile.kind = p.kind
      profile.host = field(p.host, 'host').toLowerCase()
      requireValue(
        /^[a-z0-9.-]+(:\d+)?$/.test(profile.host),
        'Enter a hostname, optionally followed by a port.'
      )
      if (profile.kind === 'https') {
        profile.login = field(p.login, 'username')
        requireValue(/^[a-zA-Z0-9_.@+-]+$/.test(profile.login), 'Enter a valid account username.')
      } else {
        profile.key = await options.ui?.pick({ kind: 'file', title: 'Choose a private key' })
        if (!profile.key) return false
        requireValue(
          path.isAbsolute(profile.key) && fs.statSync(profile.key).isFile(),
          'Choose a private key.'
        )
      }
    }
    if (p.id) {
      const existing = find(p.id, p.type)
      requireValue(existing, 'Unknown profile.')
      profile.id = p.id
      settings.profiles[settings.profiles.indexOf(existing)] = profile
    } else settings.profiles.push(profile)
    return profile.id
  }
  return async function git(action, p = {}) {
    if (p.folder === undefined) {
      if (action === 'profiles') return { profiles: publicProfiles() }
      if (action === 'saveProfile') {
        const id = await saveProfile(p)
        if (!id) return false
        persist()
        return { id }
      }
      if (action === 'removeProfile') {
        requireValue(p.confirm === true && find(p.id, p.type), 'Confirm profile removal.')
        settings.profiles = settings.profiles.filter((a) => a.id !== p.id)
        for (const choice of Object.values(settings.choices))
          if (choice[p.type] === p.id) delete choice[p.type]
        persist()
        return true
      }
    }
    if (action === 'clone') {
      const url = field(p.url, 'URL', 2048)
      const remote = parseRemote(url)
      const account = settings.profiles.find((a) => a.id === p.account && a.type === 'account')
      requireValue(!p.account || account, 'Choose a valid account.')
      const { args, env } = authentication(remote, account)
      requireValue(
        typeof p.parent === 'string' && path.isAbsolute(p.parent) && !/^[/\\]{2}/.test(p.parent),
        'Choose a local parent folder.'
      )
      const parent = fs.realpathSync.native(p.parent)
      const name = remote.destination
        .replace(/\/+$/, '')
        .split('/')
        .pop()
        .replace(/\.git$/i, '')
      requireValue(
        /^[\w.-]+$/.test(name) && !name.endsWith('.') && !/^\.git$/i.test(name),
        'Invalid repository name.'
      )
      const target = path.join(parent, name)
      requireValue(!fs.lstatSync(target, { throwIfNoEntry: false }), 'Destination already exists.')
      await run(parent, [...args, 'clone', '--no-recurse-submodules', '--', url, name], {
        env,
        network: true
      })
      if (account) {
        settings.choices[target] = { account: account.id }
        persist()
      }
      await options.registerProject?.(target)
      return target
    }
    requireValue(
      typeof p.folder === 'string' && path.isAbsolute(p.folder),
      'Open a local project first.'
    )
    const folder = fs.realpathSync.native(p.folder)
    const marker = path.join(folder, '.git')
    const hasRepo = fs.existsSync(marker)
    if (!hasRepo) {
      if (action === 'status')
        return { repository: false, changes: [], branch: '', ahead: 0, behind: 0 }
      requireValue(
        action === 'init' &&
          (p.confirm === true || (await confirm?.('Initialize a Git repository?', folder))),
        'Open the repository root or initialize this project.'
      )
      await run(folder, ['init', '-b', 'main', '.'])

      return true
    }
    const top = (await run(folder, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '')
    requireValue(fs.realpathSync.native(top) === folder, 'Open the repository root.')
    const choice = settings.choices[folder] || {}
    if (action === 'status') return stats(run, folder, await status(folder), counts)
    if (action === 'identity') {
      const get = async (key) =>
        (await run(folder, ['config', '--get', 'user.' + key], { allow: [1] })).trim()
      const [name, email] = await Promise.all([get('name'), get('email')])
      return { name, email }
    }
    if (action === 'worktrees') return trees.list(folder)
    if (action === 'profiles') return { profiles: publicProfiles(), choice }
    if (action === 'saveProfile') {
      const id = await saveProfile(p)
      if (!id) return false
      settings.choices[folder] = { ...settings.choices[folder], [p.type]: id }
      persist()
      return true
    }
    if (action === 'choose') {
      requireValue(
        ['author', 'account'].includes(p.type) && (!p.id || find(p.id, p.type)),
        'Unknown profile.'
      )
      settings.choices[folder] = { ...choice, [p.type]: p.id || '' }
      persist()
      return true
    }
    if (action === 'removeProfile') {
      requireValue(p.confirm === true && find(p.id, p.type), 'Confirm profile removal.')
      settings.profiles = settings.profiles.filter((a) => a.id !== p.id)
      persist()
      return true
    }
    if (action === 'refs') {
      const branches = (
        await run(folder, ['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads'])
      )
        .split('\n')
        .filter(Boolean)
      const names = (await run(folder, ['remote'])).split('\n').filter(Boolean)
      const remotes = []
      for (const name of names.slice(0, 20)) {
        if (!/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(name)) continue
        const remote = { name }
        for (const key of ['fetch', 'push']) {
          try {
            remote[key] = parseRemote(
              await run(folder, [
                'remote',
                'get-url',
                ...(key === 'push' ? ['--push'] : []),
                '--all',
                name
              ])
            )
          } catch {
            remote[key] = null
          }
        }
        remotes.push(remote)
      }
      return { branches, remotes }
    }
    if (action === 'history' || action === 'commitDiff') {
      const s = await status(folder)
      const commits =
        s.head === '(initial)'
          ? []
          : (await run(folder, ['log', '-40', '--format=%h%x00%an%x00%ar%x00%s%x00%H']))
              .split('\n')
              .filter(Boolean)
              .map((row) => row.split('\0'))
      if (action === 'history') return commits
      const id = commits.find((row) => row[4] === p.commit)?.[4]
      requireValue(id && /^[0-9a-f]{40,64}$/.test(id), 'Select a recent commit first.')
      return run(
        folder,
        [
          '-c',
          'core.quotePath=false',
          'show',
          '--src-prefix=a/',
          '--dst-prefix=b/',
          '--format=',
          '--patch',
          ...context(p.context),
          '--first-parent',
          '--no-color',
          '--no-ext-diff',
          '--no-textconv',
          id,
          '--'
        ],
        { limit: 524288 }
      )
    }
    requireValue(!busy.has(folder), 'A Git command is already running.')
    busy.add(folder)
    try {
      if (action === 'addWorktree') return await trees.add(folder, p)
      if (action === 'openWorktree') return await trees.open(folder, p)
      if (action === 'removeWorktree') return await trees.remove(folder, p)
      if (['stage', 'unstage', 'discard', 'applyHunk', 'diff'].includes(action))
        return await change(run, folder, action, p, await status(folder))
      if (action === 'addRemote') {
        const remote = field(p.remote, 'remote')
        requireValue(/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(remote), 'Unsupported remote name.')
        const url = field(p.url, 'URL', 2048)
        parseRemote(url)
        await run(folder, ['remote', 'add', remote, url])
      } else if (action === 'commit') {
        const message = typeof p.message === 'string' ? p.message.trim() : ''
        requireValue(
          message && message.length <= 32000 && !message.includes('\0'),
          'Enter a commit message.'
        )
        const author = find(choice.author, 'author')
        requireValue(!choice.author || author, 'Choose a valid commit author.')
        requireValue(
          p.author === undefined ||
            ((choice.author || '') === p.author.id &&
              (!author || (author.name === p.author.name && author.email === p.author.email))),
          'The commit author changed. Check it and commit again.'
        )
        const env = author
          ? {
              GIT_AUTHOR_NAME: author.name,
              GIT_AUTHOR_EMAIL: author.email,
              GIT_COMMITTER_NAME: author.name,
              GIT_COMMITTER_EMAIL: author.email
            }
          : {}
        await run(folder, ['commit', '-F', '-'], { input: message, env })
      } else if (action === 'switch' || action === 'branch') {
        const name = field(p.branch, 'branch', 255)
        requireValue(!name.startsWith('-') && !name.includes('@{'), 'Invalid branch name.')
        await run(folder, ['check-ref-format', '--branch', name])
        await run(folder, ['switch', '--no-guess', ...(action === 'branch' ? ['-c'] : []), name])
      } else if (['fetch', 'pull', 'push'].includes(action)) {
        requireValue(
          (choice.account || '') === p.account,
          'The account changed. Refresh and confirm again.'
        )
        const account = find(choice.account, 'account')
        requireValue(!choice.account || account, 'Choose a valid authentication account.')
        await transfer(folder, action, p, account)
      } else throw new Error('Unknown Git action.')
      return true
    } finally {
      busy.delete(folder)
    }
  }
}
module.exports = { createGit }
