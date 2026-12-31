const fs = require('node:fs')
const path = require('node:path')
const base = path.resolve(__dirname, '..')
const { version } = require('../package.json')

/** Wraps an application folder that already passed its smoke check in one setup program. */
async function createInstaller(folder) {
  const { build, Platform, Arch } = require('electron-builder')
  const output = path.join(base, 'artifacts/installer')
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
        differentialPackage: false
      }
    }
  })
  const file = path.join(output, 'hwork-setup-' + version + '.exe')
  fs.accessSync(file)
  return file
}
module.exports = { createInstaller }
