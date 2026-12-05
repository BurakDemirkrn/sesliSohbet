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

export interface ElectronAPI {
  isElectron: boolean
  getPttStatus: () => Promise<PttStatus>
  configurePtt: (config: PttConfig) => void
  setGlobalMuteShortcut: (config: MuteShortcutConfig) => void
  onPttState: (cb: (pressed: boolean) => void) => () => void
  onToggleMute: (cb: () => void) => () => void
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI
  }
}
