const { app, BrowserWindow, Menu, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { startServer } = require('../server/http.cjs')
const smoke = process.argv.includes('--smoke')
let owner, windowRef, idle
if (smoke) {
  const profile = process.env.HWORK_SAMPLE_DIR
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.disableHardwareAcceleration()
  setTimeout(() => app.exit(1), 120000).unref()
}

if (!smoke) {
  if (!app.requestSingleInstanceLock()) app.exit(0)
  app.on('second-instance', () => {
    const win = windowRef
    if (!win && owner) {
      void openWindow()
      return
    }
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
}
/** Only a copy made by the installer has this file, which says where new versions are published. */
function release() {
  if (smoke || !app.isPackaged || !fs.existsSync(path.join(process.resourcesPath, 'app-update.yml')))
    return
  const updater = require('electron-updater').autoUpdater
  updater.logger = null
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  return {
    updater,
    async install() {
      // The setup program ends whatever is still open, so the runtime saves its work first.
      quitting = true
      const reopen = () => {
        app.relaunch()
        app.exit()
      }
      updater.once('error', reopen)
      await owner.close().catch(() => {})
      try {
        updater.quitAndInstall(true, true)
      } catch {
        reopen()
      }
    }
  }
}
app
  .whenReady()
  .then(async () => {
    Menu.setApplicationMenu(null)
    const options = { root: app.getPath('userData'), demo: smoke, release: release() }
    try {
      owner = await startServer({ ...options, port: smoke ? 0 : 5173 })
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error
      owner = await startServer(options)
    }
    await openWindow()
  })
  .catch(async (error) => {
    console.error(error.message)
    await owner?.close()
    app.exit(1)
  })

async function openWindow() {
  clearInterval(idle)
  const win = (windowRef = new BrowserWindow({
    width: 1480,
    height: 924,
    minWidth: 900,
    minHeight: 620,
    show: false,
    backgroundColor: '#090b10',
    icon: path.join(__dirname, '../static/hwork.ico'),
    titleBarStyle: 'hidden',
    // Transparent, so the buttons take the color of whichever screen is under them.
    titleBarOverlay: { color: '#00000000', symbolColor: '#c0c0c0', height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      backgroundThrottling: !smoke,
      sandbox: true,
      nodeIntegration: false
    }
  }))
  function external(url) {
    const target = URL.parse(url)
    if (target && ['http:', 'https:'].includes(target.protocol) && target.origin !== owner.origin)
      shell.openExternal(target.href).catch(() => {})
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    external(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    external(url)
  })
  win.webContents.on('will-redirect', (event, url) => {
    if (URL.parse(url)?.origin !== owner.origin) event.preventDefault()
  })
  win.webContents.session.setPermissionRequestHandler((wc, permission, reply) =>
    reply(
      wc === win.webContents &&
        // The last two are for a remote desktop in full screen.
        ['notifications', 'clipboard-sanitized-write', 'fullscreen', 'keyboardLock'].includes(
          permission
        ) &&
        URL.parse(wc.getURL())?.origin === owner.origin
    )
  )
  win.once('closed', () => {
    windowRef = null
  })
  const errors = []
  if (smoke)
    win.webContents.on('console-message', (details) => {
      if (details.level === 'error') errors.push(details.message)
    })
  if (!smoke) win.once('ready-to-show', () => win.show())
  await win.loadURL(owner.url)
  if (smoke) await require('./live-smoke.cjs')(win, errors)
}

app.on('window-all-closed', () => {
  if (smoke || owner?.attached || !owner?.clients) return app.quit()
  idle = setInterval(() => {
    if (!owner.clients) app.quit()
  }, 500)
})
let quitting = false
app.on('before-quit', (event) => {
  if (!owner || quitting) return
  event.preventDefault()
  quitting = true
  clearInterval(idle)
  owner.close().finally(() => app.quit())
})
