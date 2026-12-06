const {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  session,
  shell,
} = require('electron')
const { autoUpdater } = require('electron-updater')
const path = require('path')

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

autoUpdater.autoDownload = true
autoUpdater.autoInstallOnAppQuit = true

const ALLOWED_PERMISSIONS = new Set([
  'media',
  'audioCapture',
  'display-capture',
  'fullscreen',
  'automatic-fullscreen',
  'speaker-selection',
])
const DEFAULT_MUTE_ACCELERATOR = 'CommandOrControl+Shift+M'
const PTT_KEY_NAMES = [
  'V',
  'C',
  'T',
  'CapsLock',
  'AltRight',
  'F8',
  'F9',
  'Backquote',
]

let uiohookMod = null
let pttKeyMap = null
let hookListenersAttached = false
let hookRunning = false
let pttEnabled = false
let pttKeyName = 'V'
let pttKeyPressed = false

let mainWindow = null
let registeredMuteAccelerator = null
let pendingScreenShare = null
let updateCheckTimer = null

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function sendUpdateStatus(payload) {
  sendToRenderer('update:status', payload)
}

function setupAutoUpdater() {
  autoUpdater.on('checking-for-update', () => {
    sendUpdateStatus({ status: 'checking' })
  })

  autoUpdater.on('update-available', (info) => {
    sendUpdateStatus({
      status: 'available',
      version: info && info.version ? info.version : undefined,
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    const percent =
      progress && typeof progress.percent === 'number'
        ? Math.round(progress.percent)
        : 0
    sendUpdateStatus({ status: 'downloading', percent })
  })

  autoUpdater.on('update-downloaded', (info) => {
    sendUpdateStatus({
      status: 'downloaded',
      version: info && info.version ? info.version : undefined,
    })
  })

  autoUpdater.on('update-not-available', () => {
    sendUpdateStatus({ status: 'not-available' })
  })

  autoUpdater.on('error', (err) => {
    console.error('[autoUpdater]', err)
    sendUpdateStatus({
      status: 'error',
      message: (err && err.message) || 'Güncelleme hatası',
    })
  })
}

function ensureUiohookLoaded() {
  if (uiohookMod) return uiohookMod

  try {
    const mod = require('uiohook-napi')
    if (!mod || !mod.uIOhook || !mod.UiohookKey) {
      return null
    }

    uiohookMod = mod
    const { UiohookKey } = mod
    pttKeyMap = {
      V: UiohookKey.V,
      C: UiohookKey.C,
      T: UiohookKey.T,
      CapsLock: UiohookKey.CapsLock,
      AltRight: UiohookKey.AltRight,
      F8: UiohookKey.F8,
      F9: UiohookKey.F9,
      Backquote: UiohookKey.Backquote,
    }

    if (!hookListenersAttached) {
      mod.uIOhook.on('keydown', (event) => {
        if (!pttEnabled || !hookRunning || !pttKeyMap) return
        const targetKeycode = pttKeyMap[pttKeyName]
        if (
          targetKeycode !== undefined &&
          event.keycode === targetKeycode &&
          !pttKeyPressed
        ) {
          pttKeyPressed = true
          sendToRenderer('ptt:state', true)
        }
      })

      mod.uIOhook.on('keyup', (event) => {
        if (!pttEnabled || !hookRunning || !pttKeyMap) return
        const targetKeycode = pttKeyMap[pttKeyName]
        if (
          targetKeycode !== undefined &&
          event.keycode === targetKeycode &&
          pttKeyPressed
        ) {
          pttKeyPressed = false
          sendToRenderer('ptt:state', false)
        }
      })

      hookListenersAttached = true
    }

    return uiohookMod
  } catch (err) {
    console.error('[ptt] uiohook-napi yüklenemedi:', err)
    return null
  }
}

function stopPttHook() {
  pttEnabled = false

  if (pttKeyPressed) {
    pttKeyPressed = false
    sendToRenderer('ptt:state', false)
  }

  if (hookRunning && uiohookMod) {
    try {
      uiohookMod.uIOhook.stop()
    } catch {
      // Hook kapatma hatalarını yoksay
    }
    hookRunning = false
  }
}

function unregisterMuteShortcut() {
  if (!registeredMuteAccelerator) return
  try {
    globalShortcut.unregister(registeredMuteAccelerator)
  } catch {
    // Kısayol zaten kaldırılmış olabilir
  }
  registeredMuteAccelerator = null
}

function setupIpcHandlers() {
  ipcMain.handle('update:getVersion', () => app.getVersion())

  ipcMain.handle('update:check', async () => {
    if (!app.isPackaged) {
      return { status: 'dev' }
    }
    try {
      await autoUpdater.checkForUpdates()
      return { status: 'checking' }
    } catch (err) {
      console.error('[autoUpdater]', err)
      return {
        status: 'error',
        message: (err && err.message) || 'Güncelleme hatası',
      }
    }
  })

  ipcMain.on('update:install', () => {
    try {
      autoUpdater.quitAndInstall(false, true)
    } catch (err) {
      console.error('[autoUpdater]', err)
    }
  })

  ipcMain.handle('ptt:status', () => {
    let available = false
    try {
      require.resolve('uiohook-napi')
      available = true
    } catch {
      available = false
    }
    return {
      available,
      keys: PTT_KEY_NAMES,
    }
  })

  ipcMain.on('ptt:configure', (_event, config) => {
    const enabled = Boolean(config && config.enabled)
    const key =
      config &&
      typeof config.key === 'string' &&
      PTT_KEY_NAMES.includes(config.key)
        ? config.key
        : 'V'

    if (!enabled) {
      stopPttHook()
      return
    }

    if (pttKeyName !== key && pttKeyPressed) {
      pttKeyPressed = false
      sendToRenderer('ptt:state', false)
    }

    pttKeyName = key
    pttEnabled = true

    const mod = ensureUiohookLoaded()
    if (!mod) {
      pttEnabled = false
      return
    }

    if (!hookRunning) {
      try {
        mod.uIOhook.start()
        hookRunning = true
      } catch (err) {
        console.error('[ptt] uIOhook başlatılamadı:', err)
        pttEnabled = false
        hookRunning = false
      }
    }
  })

  ipcMain.on('shortcut:setMute', (_event, config) => {
    unregisterMuteShortcut()

    if (!config || !config.enabled) return

    const accelerator =
      typeof config.accelerator === 'string' && config.accelerator.trim()
        ? config.accelerator.trim()
        : DEFAULT_MUTE_ACCELERATOR

    try {
      const registered = globalShortcut.register(accelerator, () => {
        sendToRenderer('shortcut:toggleMute')
      })
      if (registered) {
        registeredMuteAccelerator = accelerator
      }
    } catch {
      // Kısayol başka bir uygulama tarafından tutuluyorsa sessizce geç
    }
  })

  ipcMain.handle('screen:getSources', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    })

    return sources.map((source) => ({
      id: source.id,
      name: source.name,
      thumbnail: source.thumbnail.toDataURL(),
      isScreen: source.id.startsWith('screen:'),
    }))
  })

  ipcMain.handle('screen:selectSource', (_event, payload) => {
    const sourceId =
      payload && typeof payload.sourceId === 'string' ? payload.sourceId : null
    const withAudio = Boolean(payload && payload.withAudio)

    if (!sourceId) {
      pendingScreenShare = null
      return false
    }

    pendingScreenShare = { sourceId, withAudio }
    return true
  })
}

function setupDisplayMediaHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      const pending = pendingScreenShare ? { ...pendingScreenShare } : null
      pendingScreenShare = null

      if (!pending || !pending.sourceId) {
        callback({})
        return
      }

      const { sourceId, withAudio } = pending
      const captureAudio = Boolean(
        withAudio && request && request.audioRequested,
      )

      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
        })
        const selected = sources.find((source) => source.id === sourceId)
        if (!selected) {
          callback({})
          return
        }

        callback(
          captureAudio
            ? { video: selected, audio: 'loopback' }
            : { video: selected },
        )
      } catch {
        callback({})
      }
    },
  )
}

function createWindow() {
  const windowIconPath = app.isPackaged
    ? path.join(__dirname, '../dist/icon.png')
    : path.join(__dirname, '../public/icon.png')

  mainWindow = new BrowserWindow({
    width: 1080,
    height: 700,
    minWidth: 820,
    minHeight: 540,
    backgroundColor: '#0f1117',
    autoHideMenuBar: true,
    fullscreenable: true,
    title: 'Sesli Sohbet',
    icon: windowIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void shell.openExternal(url)
      }
    } catch {
      // Geçersiz URL'leri yoksay
    }
    return { action: 'deny' }
  })

  mainWindow.webContents.once('did-finish-load', () => {
    if (!app.isPackaged) return
    updateCheckTimer = setTimeout(() => {
      updateCheckTimer = null
      autoUpdater.checkForUpdates().catch(() => {})
    }, 3000)
  })

  mainWindow.on('closed', () => {
    if (updateCheckTimer !== null) {
      clearTimeout(updateCheckTimer)
      updateCheckTimer = null
    }
    stopPttHook()
    globalShortcut.unregisterAll()
    registeredMuteAccelerator = null
    pendingScreenShare = null
    mainWindow = null
  })

  if (!app.isPackaged) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      callback(ALLOWED_PERMISSIONS.has(permission))
    },
  )

  setupAutoUpdater()
  setupDisplayMediaHandler()
  setupIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('will-quit', () => {
  if (updateCheckTimer !== null) {
    clearTimeout(updateCheckTimer)
    updateCheckTimer = null
  }
  stopPttHook()
  globalShortcut.unregisterAll()
  registeredMuteAccelerator = null
  pendingScreenShare = null
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
