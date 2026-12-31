const { version } = require('../package.json')

const often = 4 * 3600000

function reason({ code }) {
  if (code === 'ERR_CHECKSUM_MISMATCH')
    return 'The download did not match the published file, so hwork discarded it.'
  if (
    /^ERR_UPDATER_(NO_PUBLISHED_VERSIONS|LATEST_VERSION_NOT_FOUND|CHANNEL_FILE_NOT_FOUND)$/.test(code)
  )
    return 'GitHub has no published version of hwork to compare with.'
  return 'hwork could not reach its downloads on GitHub. Check your connection.'
}

/**
 * New versions of hwork itself. `source` exists only in the installed app: `updater` is the one of
 * electron-updater and `install` closes hwork, replaces it and opens it again. `running` counts the
 * replies in progress.
 */
function createRelease({ source, running, changed, pause = 500 }) {
  let state = { phase: 'idle', latest: null, percent: 0, replies: 0, error: null }
  let checkedAt = 0,
    checking,
    waiting,
    closed = false
  const view = () => ({ supported: !!source, current: version, ...state })
  function set(patch) {
    state = { ...state, ...patch }
    if (!closed) changed(view())
  }
  const progress = ({ percent }) => {
    // One event for each point, instead of several per second.
    if (state.phase === 'downloading' && Math.floor(percent) !== state.percent)
      set({ percent: Math.floor(percent) })
  }
  // The calls below report their own failures. Without a listener the event would be thrown.
  const ignore = () => {}
  source?.updater.on('download-progress', progress)
  source?.updater.on('error', ignore)
  const failed = (error) => set({ phase: 'failed', error: reason(error) })

  async function download() {
    try {
      await source.updater.downloadUpdate()
      set({ phase: 'ready' })
    } catch (error) {
      failed(error)
    }
  }
  async function look() {
    checkedAt = Date.now()
    set({ phase: 'checking', error: null })
    try {
      const found = await source.updater.checkForUpdates()
      if (closed) return
      if (!found?.isUpdateAvailable) return set({ phase: 'idle', latest: null })
      set({ phase: 'downloading', latest: found.updateInfo.version, percent: 0 })
      void download()
    } catch (error) {
      failed(error)
    }
  }
  async function check(force) {
    if (source && ['idle', 'failed'].includes(state.phase) && (force || Date.now() - checkedAt > often))
      checking = look()
    await checking
    return view()
  }

  async function install(turn) {
    while (!closed && waiting === turn && !turn.now && running()) {
      if (state.phase !== 'waiting' || state.replies !== running())
        set({ phase: 'waiting', replies: running() })
      await new Promise((resolve) => setTimeout(resolve, pause))
    }
    if (closed || waiting !== turn) return
    set({ phase: 'installing', replies: 0 })
    try {
      await source.install()
    } catch {
      waiting = null
      set({ phase: 'failed', error: 'hwork could not start the update.' })
    }
  }

  return {
    async invoke(p = {}) {
      if (p.op === 'status') return view()
      if (p.op === 'check') return check(p.force === true)
      if (p.op === 'install') {
        if (state.phase === 'waiting') waiting.now ||= p.now === true
        else if (state.phase === 'ready') {
          waiting = { now: p.now === true }
          void install(waiting)
        } else throw Error('There is no update ready to install.')
        return view()
      }
      if (p.op === 'cancel') {
        if (state.phase !== 'waiting') throw Error('The update is not waiting.')
        waiting = null
        set({ phase: 'ready', replies: 0 })
        return view()
      }
      throw Error('Unknown update action.')
    },
    close() {
      closed = true
      source?.updater.off('download-progress', progress)
      source?.updater.off('error', ignore)
    }
  }
}
module.exports = { createRelease }
