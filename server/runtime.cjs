const fs = require('node:fs')
const path = require('node:path')
const media = require('../electron/media.cjs')
const { createUI, credential, local } = require('./ui.cjs')
/** The forms that carry a typed password to the vault. */
const signsIn = { databases: ['add', 'edit', 'test'], servers: ['save', 'test'] }

/** Git actions that manage saved profiles and need no project. */
const profileActions = new Set(['profiles', 'saveProfile', 'removeProfile'])

function optional(file, factory, ...args) {
  try {
    return require(file)[factory](...args)
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    const unavailable = () => {
      throw Error(factory + ' is unavailable. Check the installed modules.')
    }
    return Object.assign(unavailable, {
      unavailable: true,
      invoke: unavailable,
      endpoint: unavailable,
      grants: unavailable,
      checkFolder: unavailable,
      catalog: unavailable
    })
  }
}
function createRuntime({ root, demo = false, ui: injected, origin, release: source }) {
  const listeners = new Set()
  function push(event) {
    for (const send of listeners) send(event)
    if (notifications && event.event === 'request')
      push({
        event: 'notify',
        title: event.request.kind === 'question' ? 'Reply requested' : 'Approval requested',
        thread: event.request.thread
      })
  }
  const interactions = createUI(push, () => listeners.size > 0, demo ? root : undefined)
  const ui = injected || interactions
  const fixture = demo ? require('../electron/fixture.cjs')(root) : null
  const pick = (type, extensions) =>
    ui.pick({
      kind: type === 'openDirectory' ? 'folder' : 'file',
      title: type === 'openDirectory' ? 'Choose a folder' : 'Choose a file',
      extensions
    })
  const confirm = (title, detail, confirm = 'Allow once') => ui.confirm({ title, detail, confirm })
  const chosenFiles = new Set()
  let notifications = true,
    workspace
  const vault = optional('../electron/vault.cjs', 'createVault', root, {
    prompt: async (label, { temporary, signal } = {}) =>
      (await ui.password?.({ title: 'Sign in', detail: label, temporary, signal })) ?? null
  })
  const servers = optional('../electron/servers/index.cjs', 'createServers', root, {
    ui,
    vault,
    push,
    desktopEngine: demo ? path.join(__dirname, '../electron/demo/desktop-worker.cjs') : undefined
  })
  const databases = optional('../electron/databases/index.cjs', 'createDatabases', root, {
    ui,
    demo,
    vault,
    push,
    servers,
    pickFile: async (options) => {
      const file = await ui.pick(options)
      if (file) chosenFiles.add(file)
      return file
    }
  })
  const agent = optional('../electron/agent/index.cjs', 'createAgentTools', {
    root,
    servers,
    databases,
    origin,
    ask: (...args) => workspace.ask?.(...args) ?? false,
    changed: (thread) => push({ event: 'grants', thread }),
    orchestrator: () => workspace.orchestrator,
    serverOf: (thread) => workspace.serverOf?.(thread) ?? null,
    captures: () => workspace.captures?.() ?? 'off'
  })
  if (origin) agent.setOrigin?.(origin)
  const host = {
    agentEndpoint: agent.handle ? agent.endpoint : undefined,
    ui,
    pick,
    confirm,
    servers,
    databases,
    agent,
    tools: agent,
    push,
    demo,
    test: demo,
    provider: fixture?.provider,
    transcripts: demo
      ? require('../electron/demo/transcripts.cjs').seedTranscripts(root)
      : require('../electron/ledger/index.cjs').homes(),
    /** The chat that asked already approved it, or has full access. */
    worktree: async (folder, branch) => {
      const current = (await git('worktrees', { folder })).find((entry) => entry.current)
      return git('addWorktree', { folder, branch, head: current?.head, confirm: true })
    },
    /** The text of what a commit would hold, for the quiz of Learn mode. */
    async changes(folder, all, wanted, limit) {
      // The panel may be running a Git command of its own in this folder.
      const patiently = async (action, p) => {
        for (let tries = 0; ; tries++)
          try {
            return await git(action, { folder, ...p })
          } catch (error) {
            if (tries >= 40 || !/already running/.test(error.message)) throw error
            await new Promise((resolve) => setTimeout(resolve, 100))
          }
      }
      const { changes } = await patiently('status')
      let diff = '',
        files = 0
      for (const { path, index, work } of changes) {
        if (!wanted(path) || diff.length >= limit) continue
        for (const staged of all ? [true, false] : [true]) {
          if ((staged ? index : work) === '.') continue
          const text = await patiently('diff', { path, staged }).catch(() => '')
          if (!text) continue
          files++
          diff += text + '\n'
        }
      }
      return { files, diff: diff.slice(0, limit) }
    },
    saveBackup: () =>
      ui.pick({
        kind: 'save',
        title: 'Export chats to a new file',
        name: 'hwork-chats.hwork',
        extensions: ['hwork']
      }),
    notify: (id) => push(id ? { event: 'thread', id } : { event: 'threads' }),
    completed(task, step, thread) {
      if (notifications && ['Done', 'Failed'].includes(step))
        push({
          event: 'notify',
          title: (task ? 'Subagent' : 'Reply') + (step === 'Done' ? ' completed' : ' failed'),
          thread: thread ?? ''
        })
    }
  }
  workspace = optional('../electron/workspace.cjs', 'createWorkspace', root, host)
  const git = optional('../electron/git/index.cjs', 'createGit', root, {
    ui,
    push,
    confirm,
    registerProject: (folder) => workspace.registerProject(folder)
  })
  const files = optional('../electron/files/index.cjs', 'createFiles', { push })
  const terminal = optional('../electron/terminal.cjs', 'createTerminal', {
    checkFolder: workspace.checkFolder,
    ui,
    push,
    confirm
  })
  const release = require('../electron/release.cjs').createRelease({
    source: source ?? (demo ? require('../electron/demo/release.cjs').release() : null),
    running: () => workspace.running?.() ?? 0,
    changed: (value) => push({ event: 'release', value })
  })
  const modules = new Map(
    Object.entries({
      workspace,
      providers: (action, p) => {
        if (action !== 'catalog' && action !== 'updates') throw Error('Unknown provider action.')
        return workspace.invoke(action, p)
      },
      git,
      files,
      terminal,
      servers,
      databases,
      release: (action, p) => {
        if (action !== 'update') throw Error('Unknown update action.')
        return release.invoke(p)
      },
      ui: interactions,
      grants: (a, p) => agent.grants(a, p)
    })
  )
  async function call(module, action, p = {}) {
    await ready
    if (
      !modules.has(module) ||
      typeof action !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(action) ||
      !p ||
      Object.getPrototypeOf(p) !== Object.prototype
    )
      throw Error('Invalid runtime request.')
    if (['password', 'passphrase', 'secret'].some((key) => Object.hasOwn(p, key)))
      throw Error('Send a password as the credential of a connection.')
    if (Object.hasOwn(p, 'credential')) {
      if (!signsIn[module]?.includes(action)) throw Error('This action takes no password.')
      p = { ...p, credential: credential(p.credential) }
    }
    if ((module === 'databases' && action === 'read') || (module === 'servers' && action === 'logs'))
      throw Error('Use a thread permission request')
    if (
      module === 'databases' &&
      ((action === 'add' && p.scratch !== true) || (action === 'test' && !p.id)) &&
      ['sqlite', 'duckdb'].includes(p.engine)
    ) {
      if (!chosenFiles.has(p.file)) throw Error('Select the database file with Browse.')
    }
    if (module === 'git' && action === 'clone') {
      const parent = local(p.parent)
      if (!fs.statSync(parent).isDirectory()) throw Error('Choose an existing parent directory.')
    } else if (
      module === 'files' ||
      (module === 'git' && !(p.folder === undefined && profileActions.has(action)))
    )
      workspace.checkFolder(p.folder)
    if (module === 'workspace' && action === 'notifications') {
      notifications = p.enabled === true
      return true
    }
    const service = modules.get(module)
    const result = await (typeof service === 'function'
      ? service(action, p)
      : service.invoke(action, p))
    if (module === 'grants' && action !== 'list') push({ event: 'grants', thread: p.thread })
    if (module === 'databases' && ['add', 'edit', 'delete', 'lock', 'unlock'].includes(action))
      push({ event: 'databases' })
    if (
      module === 'workspace' &&
      ['new', 'project', 'rename', 'archive', 'pin', 'fork', 'settle', 'configure'].includes(action)
    )
      push({ event: 'threads' })
    if (module === 'workspace' && (action === 'project' || (action === 'projects' && p.op !== 'list')))
      push({ event: 'projects' })
    return result
  }
  let seeded,
    resumed = false,
    closed = false
  const ready = (async () => {
    if (!demo) return
    if (workspace.registerProject && !fs.existsSync(path.join(root, 'Orbit Console')))
      await require('../electron/fixture.cjs').seedDemo(workspace, root)
    const resources = '../electron/demo/resources.cjs'
    if (
      !servers.unavailable &&
      !databases.unavailable &&
      fs.existsSync(path.join(__dirname, resources))
    )
      seeded = await require(resources).seedResources({ root, servers, databases })
  })()
  return {
    ready,
    call,
    subscribe(listener) {
      listeners.add(listener)
      // Waits for a window, so that approvals have someone to answer them.
      if (!resumed) {
        resumed = true
        void ready.then(() => closed || workspace.resume?.()).catch(() => {})
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) interactions.close()
      }
    },
    mount(req, res) {
      if (agent.handle) return agent.handle(req, res)
      res.writeHead(503).end('Agent tools unavailable.')
    },
    /** Pictures, video and sound that messages point to. */
    media: (req, res) => media.serve(req, res, workspace.folderOf, servers.open),
    /** The pictures of a remote desktop for one window. */
    desktop: (id, send) => servers.desktop(id, send),
    async close() {
      closed = true
      listeners.clear()
      interactions.close()
      release.close()
      for (const service of [files, git, terminal, agent, workspace, servers, databases, seeded, vault])
        await service?.close?.()
    }
  }
}
module.exports = { createRuntime }
