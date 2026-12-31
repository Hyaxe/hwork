const { contextBridge } = require('electron')
contextBridge.exposeInMainWorld('hwork', { desktop: true })
