const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  getPttStatus: () => ipcRenderer.invoke('ptt:status'),
  configurePtt: (config) => ipcRenderer.send('ptt:configure', config),
  setGlobalMuteShortcut: (config) => ipcRenderer.send('shortcut:setMute', config),
  onPttState: (cb) => {
    const listener = (_event, pressed) => {
      cb(Boolean(pressed))
    }
    ipcRenderer.on('ptt:state', listener)
    return () => {
      ipcRenderer.removeListener('ptt:state', listener)
    }
  },
  onToggleMute: (cb) => {
    const listener = () => {
      cb()
    }
    ipcRenderer.on('shortcut:toggleMute', listener)
    return () => {
      ipcRenderer.removeListener('shortcut:toggleMute', listener)
    }
  },
  getScreenSources: () => ipcRenderer.invoke('screen:getSources'),
  selectScreenSource: (payload) =>
    ipcRenderer.invoke('screen:selectSource', payload),
  getAppVersion: () => ipcRenderer.invoke('update:getVersion'),
  notifyRendererReady: () => ipcRenderer.send('renderer-ready'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.send('update:download'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onUpdateStatus: (cb) => {
    const listener = (_event, status) => {
      cb(status)
    }
    ipcRenderer.on('update:status', listener)
    return () => {
      ipcRenderer.removeListener('update:status', listener)
    }
  },
})
