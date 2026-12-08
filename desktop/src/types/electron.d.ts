export type PttKey =
  | 'V'
  | 'C'
  | 'T'
  | 'CapsLock'
  | 'AltRight'
  | 'F8'
  | 'F9'
  | 'Backquote'

export interface PttStatus {
  available: boolean
  keys: PttKey[]
}

export interface PttConfig {
  enabled: boolean
  key: PttKey | string
}

export interface MuteShortcutConfig {
  enabled: boolean
  accelerator?: string
}

export interface ScreenSource {
  id: string
  name: string
  thumbnail: string
  isScreen: boolean
}

export interface SelectScreenSourcePayload {
  sourceId: string
  withAudio: boolean
}

export type UpdateStatus =
  | { status: 'idle' }
  | { status: 'dev' }
  | { status: 'checking' }
  | { status: 'available'; version?: string; percent?: number }
  | { status: 'downloading'; version?: string; percent: number }
  | { status: 'downloaded'; version?: string; percent?: number }
  | { status: 'not-available' }
  | { status: 'error'; message: string }

export interface ElectronAPI {
  isElectron: boolean
  getPttStatus: () => Promise<PttStatus>
  configurePtt: (config: PttConfig) => void
  setGlobalMuteShortcut: (config: MuteShortcutConfig) => void
  onPttState: (cb: (pressed: boolean) => void) => () => void
  onToggleMute: (cb: () => void) => () => void
  getScreenSources: () => Promise<ScreenSource[]>
  selectScreenSource: (payload: SelectScreenSourcePayload) => Promise<boolean>
  getAppVersion: () => Promise<string>
  notifyRendererReady: () => void
  checkForUpdates: () => Promise<UpdateStatus>
  downloadUpdate: () => void
  installUpdate: () => void
  onUpdateStatus: (cb: (status: UpdateStatus) => void) => () => void
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI
  }
}
