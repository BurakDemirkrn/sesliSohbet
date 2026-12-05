const { app, BrowserWindow, globalShortcut, ipcMain, session } = require('electron')
const path = require('path')

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

const ALLOWED_PERMISSIONS = new Set(['media', 'audioCapture'])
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

let uIOhook = null
let UiohookKey = null
let pttAvailable = false

try {
  const uiohookModule = require('uiohook-napi')
  if (uiohookModule && uiohookModule.uIOhook && uiohookModule.UiohookKey) {
    uIOhook = uiohookModule.uIOhook
    UiohookKey = uiohookModule.UiohookKey
    pttAvailable = true
  }
} catch {
  pttAvailable = false
}

const PTT_KEY_MAP = UiohookKey
  ? {
      V: UiohookKey.V,
      C: UiohookKey.C,
      T: UiohookKey.T,
      CapsLock: UiohookKey.CapsLock,
      AltRight: UiohookKey.AltRight,
      F8: UiohookKey.F8,
      F9: UiohookKey.F9,
      Backquote: UiohookKey.Backquote,
    }
  : {}

let mainWindow = null
let hookStarted = false
let pttEnabled = false
let pttTargetKeycode = null
let isPressed = false
let registeredMuteAccelerator = null

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function releasePttIfPressed() {
  if (isPressed) {
    isPressed = false
    sendToRenderer('ptt:state', false)
  }
}

function handleHookKeyDown(event) {
  if (!pttEnabled || pttTargetKeycode === null) return
  if (event.keycode === pttTargetKeycode && !isPressed) {
    isPressed = true
    sendToRenderer('ptt:state', true)
  }
}

function handleHookKeyUp(event) {
  if (!pttEnabled || pttTargetKeycode === null) return
  if (event.keycode === pttTargetKeycode && isPressed) {
    isPressed = false
    sendToRenderer('ptt:state', false)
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
  ipcMain.handle('ptt:status', () => ({
    available: pttAvailable,
    keys: PTT_KEY_NAMES,
  }))

  ipcMain.on('ptt:configure', (_event, config) => {
    const enabled = Boolean(config && config.enabled)
    const key = config && typeof config.key === 'string' ? config.key : 'V'
    const keycode = Object.prototype.hasOwnProperty.call(PTT_KEY_MAP, key)
      ? PTT_KEY_MAP[key]
      : null

    if (!pttAvailable || !uIOhook || !enabled || keycode === null) {
      releasePttIfPressed()
      pttEnabled = false
      pttTargetKeycode = null
      return
    }

    if (pttTargetKeycode !== keycode) {
      releasePttIfPressed()
    }

    pttTargetKeycode = keycode
    pttEnabled = true

    if (!hookStarted) {
      try {
        uIOhook.on('keydown', handleHookKeyDown)
        uIOhook.on('keyup', handleHookKeyUp)
        uIOhook.start()
        hookStarted = true
      } catch {
        pttAvailable = false
        pttEnabled = false
        pttTargetKeycode = null
        isPressed = false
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
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 640,
    minWidth: 720,
    minHeight: 500,
    backgroundColor: '#0f1117',
    autoHideMenuBar: true,
    title: 'Ekip Ses',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.on('closed', () => {
    mainWindow = null
    pttEnabled = false
    pttTargetKeycode = null
    isPressed = false
    unregisterMuteShortcut()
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

  setupIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  registeredMuteAccelerator = null

  if (hookStarted && uIOhook) {
    try {
      uIOhook.stop()
    } catch {
      // Çıkış sırasında oluşabilecek hook kapatma hatalarını yoksay
    }
    hookStarted = false
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
