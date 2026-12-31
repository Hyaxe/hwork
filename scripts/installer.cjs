const fs = require('node:fs')
const path = require('node:path')
const base = path.resolve(__dirname, '..')
const { version } = require('../package.json')
/** Where the installed app looks for new versions. scripts/release.mjs publishes there. */
const feed = { provider: 'github', owner: 'Hyaxe', repo: 'hwork' }

/** Wraps an application folder that already passed its smoke check in one setup program. */
async function createInstaller(folder) {
  const { build, Platform, Arch } = require('electron-builder')
  const output = path.join(base, 'artifacts/installer')
  // electron-builder does not write it for a folder that is already packed.
  fs.writeFileSync(
    path.join(folder, 'resources/app-update.yml'),
    Object.entries({ ...feed, updaterCacheDirName: 'hwork-updater' })
      .map(([key, value]) => key + ': ' + value + '\n')
      .join('')
  )
  await build({
    targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
    prepackaged: folder,
    projectDir: base,
    publish: 'never',
    config: {
      appId: 'com.hwork.desktop',
      productName: 'hwork',
      directories: { output },
      artifactName: 'hwork-setup-${version}.${ext}',
      compression: 'normal',
      npmRebuild: false,
      publish: feed,
      win: { icon: path.join(base, 'static/hwork.ico'), executableName: 'hwork' },
      nsis: {
        // A wizard for the current user: no administrator prompt, and the folder can be chosen.
        oneClick: false,
        perMachine: false,
        allowElevation: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: 'hwork',
        uninstallDisplayName: 'hwork',
        // Threads, connections and settings stay in the user's profile.
        deleteAppDataOnUninstall: false,
        // Writes the block map that lets an update download only what changed.
        differentialPackage: true
      }
    }
  })
  const file = path.join(output, 'hwork-setup-' + version + '.exe')
  fs.accessSync(file)
  return file
}
module.exports = { createInstaller, feed }
