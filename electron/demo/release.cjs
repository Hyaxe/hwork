const { EventEmitter } = require('node:events')
const { setTimeout: wait } = require('node:timers/promises')

/** A newer version that downloads in a moment and never replaces anything. */
function release() {
  const updater = new EventEmitter()
  updater.checkForUpdates = async () => ({
    isUpdateAvailable: true,
    updateInfo: { version: '9.0.0' }
  })
  updater.downloadUpdate = async () => {
    for (let percent = 0; percent < 100; percent += 10) {
      updater.emit('download-progress', { percent })
      await wait(120, null, { ref: false })
    }
  }
  return {
    updater,
    install: async () => {
      throw Error('The demo has nothing to replace.')
    }
  }
}
module.exports = { release }
