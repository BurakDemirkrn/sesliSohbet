import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useConnectionState,
  useIsMuted,
  useIsSpeaking,
  useLocalParticipant,
  useMediaDeviceSelect,
  useParticipants,
  useRoomContext,
} from '@livekit/components-react'
import { ConnectionState, Track } from 'livekit-client'
import type { Participant, RoomOptions } from 'livekit-client'
import type { PttKey, PttStatus } from './types/electron'
import {
  playDeafenOff,
  playDeafenOn,
  playMicOff,
  playMicOn,
} from './utils/sounds'
import './App.css'

const API_URL = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
const DEFAULT_ROOM = 'ana-oda'
const GLOBAL_MUTE_ACCELERATOR = 'CommandOrControl+Shift+M'
const PTT_RELEASE_DELAY_MS = 200

const STORAGE_KEYS = {
  username: 'ekip-ses:username',
  audioInputId: 'ekip-ses:audioInputId',
  audioOutputId: 'ekip-ses:audioOutputId',
  talkMode: 'ekip-ses:talkMode',
  pttKey: 'ekip-ses:pttKey',
  soundEnabled: 'ekip-ses:soundEnabled',
} as const

const DEFAULT_PTT_KEYS: PttKey[] = [
  'V',
  'C',
  'T',
  'CapsLock',
  'AltRight',
  'F8',
  'F9',
  'Backquote',
]

const PTT_KEY_LABELS: Record<PttKey, string> = {
  V: 'V',
  C: 'C',
  T: 'T',
  CapsLock: 'CapsLock',
  AltRight: 'AltRight (Sağ Alt)',
  F8: 'F8',
  F9: 'F9',
  Backquote: 'Backquote (` / ")',
}

const ROOM_OPTIONS: RoomOptions = {
  audioCaptureDefaults: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
}

type TalkMode = 'open' | 'ptt'

interface SessionInfo {
  token: string
  url: string
  room: string
  identity: string
  initialAudio: boolean
}

interface TokenApiResponse {
  token?: string
  url?: string
  room?: string
  identity?: string
  detail?: string
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Depolama erişilemezse sessizce geç
  }
}

function loadSavedUsername(): string {
  return readStorage(STORAGE_KEYS.username) ?? ''
}

function loadSavedTalkMode(): TalkMode {
  return readStorage(STORAGE_KEYS.talkMode) === 'ptt' ? 'ptt' : 'open'
}

function loadSavedPttKey(): PttKey {
  const saved = readStorage(STORAGE_KEYS.pttKey)
  if (saved && DEFAULT_PTT_KEYS.includes(saved as PttKey)) {
    return saved as PttKey
  }
  return 'V'
}

function loadSavedSoundEnabled(): boolean {
  const saved = readStorage(STORAGE_KEYS.soundEnabled)
  return saved === null ? true : saved !== 'false'
}

function getInitials(displayName: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join('').toLocaleUpperCase('tr-TR')
  }
  const first = Array.from(parts[0])[0] ?? ''
  const second = Array.from(parts[1])[0] ?? ''
  return `${first}${second}`.toLocaleUpperCase('tr-TR')
}

function MicOnIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  )
}

function MicOffIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="2" x2="22" y1="2" y2="22" />
      <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
      <path d="M5 10v2a7 7 0 0 0 12 5" />
      <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
      <path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  )
}

function HeadphonesOnIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" />
    </svg>
  )
}

function HeadphonesOffIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="2" x2="22" y1="2" y2="22" />
      <path d="M21 14h-1.34" />
      <path d="M21 15.5V12a9 9 0 0 0-13.56-7.77" />
      <path d="M4.22 7.3A9 9 0 0 0 3 12v7a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3" />
      <path d="M16 19a2 2 0 0 0 2 2h1a2 2 0 0 0 1.72-1" />
    </svg>
  )
}

function SettingsIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="18" x2="6" y1="6" y2="18" />
      <line x1="6" x2="18" y1="6" y2="18" />
    </svg>
  )
}

function LeaveIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" x2="9" y1="12" y2="12" />
    </svg>
  )
}

interface ParticipantCardProps {
  participant: Participant
  isLocal: boolean
  isLocalDeafened: boolean
}

function ParticipantCard({
  participant,
  isLocal,
  isLocalDeafened,
}: ParticipantCardProps) {
  const isSpeaking = useIsSpeaking(participant)
  const isMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
  })

  const displayName = participant.name?.trim() || participant.identity
  const initials = getInitials(displayName)
  const isSpeakingActive = isSpeaking && !isMuted
  const showDeafened = isLocal && isLocalDeafened

  return (
    <article
      className={`participant-card${isSpeakingActive ? ' participant-card--speaking' : ''}`}
    >
      <div
        className={`participant-avatar${isSpeakingActive ? ' participant-avatar--speaking' : ''}`}
        aria-hidden="true"
      >
        <span>{initials}</span>
        {showDeafened ? (
          <span className="avatar-muted-dot" title="Kulaklık kapalı">
            <HeadphonesOffIcon />
          </span>
        ) : isMuted ? (
          <span className="avatar-muted-dot" title="Susturuldu">
            <MicOffIcon />
          </span>
        ) : null}
      </div>

      <div className="participant-meta">
        <div className="participant-name-row">
          <span className="participant-name" title={displayName}>
            {displayName}
          </span>
          {isLocal && <span className="participant-self-tag">(Sen)</span>}
        </div>

        <div className="participant-status-row">
          {showDeafened ? (
            <span className="status-badge status-badge--muted">
              <HeadphonesOffIcon />
              Kulaklık kapalı
            </span>
          ) : isMuted ? (
            <span className="status-badge status-badge--muted">
              <MicOffIcon />
              Susturuldu
            </span>
          ) : isSpeakingActive ? (
            <span className="status-badge status-badge--speaking">
              Konuşuyor
            </span>
          ) : (
            <span className="status-badge status-badge--idle">
              Mikrofon açık
            </span>
          )}
        </div>
      </div>
    </article>
  )
}

interface AudioSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  audioInputDevices: MediaDeviceInfo[]
  activeAudioInputId: string
  onSelectAudioInput: (deviceId: string) => void
  audioOutputDevices: MediaDeviceInfo[]
  activeAudioOutputId: string
  onSelectAudioOutput: (deviceId: string) => void
  talkMode: TalkMode
  onTalkModeChange: (mode: TalkMode) => void
  pttKey: PttKey
  onPttKeyChange: (key: PttKey) => void
  availablePttKeys: PttKey[]
  isElectron: boolean
  pttAvailable: boolean
  soundEnabled: boolean
  onSoundEnabledChange: (enabled: boolean) => void
}

function AudioSettingsModal({
  isOpen,
  onClose,
  audioInputDevices,
  activeAudioInputId,
  onSelectAudioInput,
  audioOutputDevices,
  activeAudioOutputId,
  onSelectAudioOutput,
  talkMode,
  onTalkModeChange,
  pttKey,
  onPttKeyChange,
  availablePttKeys,
  isElectron,
  pttAvailable,
  soundEnabled,
  onSoundEnabledChange,
}: AudioSettingsModalProps) {
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="audio-settings-title"
    >
      <div
        className="settings-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="settings-header">
          <div>
            <h2 id="audio-settings-title" className="settings-title">
              Ses Ayarları
            </h2>
            <p className="settings-subtitle">
              Cihazlar, konuşma modu ve sesli bildirimler
            </p>
          </div>
          <button
            type="button"
            className="btn-icon-close"
            onClick={onClose}
            aria-label="Ayarları kapat"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="settings-body">
          <div className="settings-field">
            <label htmlFor="audio-input-select">Mikrofon</label>
            <select
              id="audio-input-select"
              value={activeAudioInputId}
              onChange={(event) => onSelectAudioInput(event.target.value)}
              disabled={audioInputDevices.length === 0}
            >
              {audioInputDevices.length === 0 ? (
                <option value="">Mikrofon bulunamadı</option>
              ) : (
                audioInputDevices.map((device, index) => (
                  <option
                    key={device.deviceId || `input-${index}`}
                    value={device.deviceId}
                  >
                    {device.label || `Mikrofon ${index + 1}`}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="settings-field">
            <label htmlFor="audio-output-select">Hoparlör</label>
            <select
              id="audio-output-select"
              value={activeAudioOutputId}
              onChange={(event) => onSelectAudioOutput(event.target.value)}
              disabled={audioOutputDevices.length === 0}
            >
              {audioOutputDevices.length === 0 ? (
                <option value="">Varsayılan hoparlör</option>
              ) : (
                audioOutputDevices.map((device, index) => (
                  <option
                    key={device.deviceId || `output-${index}`}
                    value={device.deviceId}
                  >
                    {device.label || `Hoparlör ${index + 1}`}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="settings-divider" />

          <div className="settings-field">
            <span className="settings-label">Konuşma Modu</span>
            <div className="mode-toggle" role="radiogroup" aria-label="Konuşma Modu">
              <button
                type="button"
                role="radio"
                aria-checked={talkMode === 'open'}
                className={`mode-option${talkMode === 'open' ? ' mode-option--active' : ''}`}
                onClick={() => onTalkModeChange('open')}
              >
                Açık Mikrofon
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={talkMode === 'ptt'}
                className={`mode-option${talkMode === 'ptt' ? ' mode-option--active' : ''}`}
                onClick={() => onTalkModeChange('ptt')}
              >
                Bas-Konuş (PTT)
              </button>
            </div>
          </div>

          {talkMode === 'open' ? (
            <div className="settings-note">
              <span>Global Sustur/Aç Kısayolu:</span>
              <kbd className="kbd-badge">Ctrl+Shift+M</kbd>
              {!isElectron && (
                <span className="settings-note-muted">
                  (Masaüstü uygulamasında arka planda çalışır)
                </span>
              )}
            </div>
          ) : (
            <>
              <div className="settings-field">
                <label htmlFor="ptt-key-select">Bas-Konuş Tuşu</label>
                <select
                  id="ptt-key-select"
                  value={pttKey}
                  onChange={(event) =>
                    onPttKeyChange(event.target.value as PttKey)
                  }
                >
                  {availablePttKeys.map((key) => (
                    <option key={key} value={key}>
                      {PTT_KEY_LABELS[key] ?? key}
                    </option>
                  ))}
                </select>
              </div>

              {!isElectron ? (
                <div className="settings-note settings-note--warn">
                  Tarayıcı modunda global Bas-Konuş desteklenmez. Arka planda
                  tuş yakalama için Electron masaüstü uygulamasını kullan.
                </div>
              ) : !pttAvailable ? (
                <div className="settings-note settings-note--warn">
                  Global Bas-Konuş modülü (uiohook-napi) bulunamadı. Paket
                  kurulduğunda otomatik etkinleşir.
                </div>
              ) : null}
            </>
          )}

          <div className="settings-divider" />

          <div className="settings-switch-row">
            <div>
              <span className="settings-label">Sesli Bildirimler (Bip)</span>
              <p className="settings-hint">
                Mikrofon ve kulaklık değişimlerinde hafif uyarı sesi çal
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={soundEnabled}
              className={`switch-control${soundEnabled ? ' switch-control--on' : ''}`}
              onClick={() => onSoundEnabledChange(!soundEnabled)}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

interface VoiceRoomViewProps {
  roomName: string
  notice: string | null
  onClearNotice: () => void
  onLeave: () => void
  isDeafened: boolean
  onSetDeafened: (next: boolean) => void
  talkMode: TalkMode
  onTalkModeChange: (mode: TalkMode) => void
  pttKey: PttKey
  onPttKeyChange: (key: PttKey) => void
  soundEnabled: boolean
  onSoundEnabledChange: (enabled: boolean) => void
  isElectron: boolean
  pttStatus: PttStatus
}

function VoiceRoomView({
  roomName,
  notice,
  onClearNotice,
  onLeave,
  isDeafened,
  onSetDeafened,
  talkMode,
  onTalkModeChange,
  pttKey,
  onPttKeyChange,
  soundEnabled,
  onSoundEnabledChange,
  isElectron,
  pttStatus,
}: VoiceRoomViewProps) {
  const room = useRoomContext()
  const participants = useParticipants()
  const { localParticipant, isMicrophoneEnabled, lastMicrophoneError } =
    useLocalParticipant()
  const connectionState = useConnectionState()

  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isTogglingMic, setIsTogglingMic] = useState(false)
  const [isPttActive, setIsPttActive] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const handleDeviceError = useCallback((deviceError: Error) => {
    setActionError(
      deviceError.message || 'Ses cihazı değiştirilirken bir hata oluştu.',
    )
  }, [])

  const {
    devices: audioInputDevices,
    activeDeviceId: activeAudioInputId,
    setActiveMediaDevice: setAudioInputDevice,
  } = useMediaDeviceSelect({
    kind: 'audioinput',
    requestPermissions: isSettingsOpen,
    onError: handleDeviceError,
  })

  const {
    devices: audioOutputDevices,
    activeDeviceId: activeAudioOutputId,
    setActiveMediaDevice: setAudioOutputDevice,
  } = useMediaDeviceSelect({
    kind: 'audiooutput',
    requestPermissions: isSettingsOpen,
    onError: handleDeviceError,
  })

  const isConnected = connectionState === ConnectionState.Connected

  // Güncel state değerlerini IPC callback'leri ve zamanlayıcılar için ref'lerde tut
  const micBeforeDeafenRef = useRef(false)
  const pttReleaseTimerRef = useRef<number | null>(null)
  const appliedInputRef = useRef(false)
  const appliedOutputRef = useRef(false)
  const isTogglingMicRef = useRef(false)

  const isConnectedRef = useRef(isConnected)
  const isDeafenedRef = useRef(isDeafened)
  const isMicEnabledRef = useRef(isMicrophoneEnabled)
  const talkModeRef = useRef(talkMode)
  const pttKeyRef = useRef(pttKey)
  const soundEnabledRef = useRef(soundEnabled)

  useEffect(() => {
    isConnectedRef.current = isConnected
  }, [isConnected])
  useEffect(() => {
    isDeafenedRef.current = isDeafened
  }, [isDeafened])
  useEffect(() => {
    isMicEnabledRef.current = isMicrophoneEnabled
  }, [isMicrophoneEnabled])
  useEffect(() => {
    talkModeRef.current = talkMode
  }, [talkMode])
  useEffect(() => {
    pttKeyRef.current = pttKey
  }, [pttKey])
  useEffect(() => {
    soundEnabledRef.current = soundEnabled
  }, [soundEnabled])

  const playCue = useCallback((fn: () => void) => {
    if (soundEnabledRef.current) {
      fn()
    }
  }, [])

  const clearPttReleaseTimer = useCallback(() => {
    if (pttReleaseTimerRef.current !== null) {
      window.clearTimeout(pttReleaseTimerRef.current)
      pttReleaseTimerRef.current = null
    }
  }, [])

  // Odaya bağlandığında kayıtlı mikrofon cihazını uygula
  useEffect(() => {
    if (!isConnected || appliedInputRef.current || audioInputDevices.length === 0) {
      return
    }
    const savedId = readStorage(STORAGE_KEYS.audioInputId)
    appliedInputRef.current = true
    if (
      savedId &&
      savedId !== activeAudioInputId &&
      audioInputDevices.some((d) => d.deviceId === savedId)
    ) {
      void setAudioInputDevice(savedId).catch(() => {})
    }
  }, [isConnected, audioInputDevices, activeAudioInputId, setAudioInputDevice])

  // Odaya bağlandığında kayıtlı hoparlör cihazını uygula
  useEffect(() => {
    if (!isConnected || appliedOutputRef.current || audioOutputDevices.length === 0) {
      return
    }
    const savedId = readStorage(STORAGE_KEYS.audioOutputId)
    appliedOutputRef.current = true
    if (
      savedId &&
      savedId !== activeAudioOutputId &&
      audioOutputDevices.some((d) => d.deviceId === savedId)
    ) {
      void setAudioOutputDevice(savedId).catch(() => {})
    }
  }, [
    isConnected,
    audioOutputDevices,
    activeAudioOutputId,
    setAudioOutputDevice,
  ])

  const handleSelectAudioInput = useCallback(
    (deviceId: string) => {
      if (!deviceId) return
      writeStorage(STORAGE_KEYS.audioInputId, deviceId)
      setActionError(null)
      void setAudioInputDevice(deviceId).catch(() => {})
    },
    [setAudioInputDevice],
  )

  const handleSelectAudioOutput = useCallback(
    (deviceId: string) => {
      if (!deviceId) return
      writeStorage(STORAGE_KEYS.audioOutputId, deviceId)
      setActionError(null)
      void setAudioOutputDevice(deviceId).catch(() => {})
    },
    [setAudioOutputDevice],
  )

  const handleToggleMicrophone = useCallback(async () => {
    if (isTogglingMicRef.current || !isConnectedRef.current) return
    isTogglingMicRef.current = true
    setIsTogglingMic(true)
    setActionError(null)
    onClearNotice()

    try {
      if (isDeafenedRef.current) {
        // Deafen açıkken mikrofona basılırsa Deafen otomatik kapansın
        micBeforeDeafenRef.current = false
        onSetDeafened(false)
        if (talkModeRef.current === 'open') {
          await localParticipant.setMicrophoneEnabled(true)
          playCue(playMicOn)
        } else {
          playCue(playDeafenOff)
        }
        return
      }

      const nextEnabled = !isMicEnabledRef.current
      await localParticipant.setMicrophoneEnabled(nextEnabled)
      playCue(nextEnabled ? playMicOn : playMicOff)
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Mikrofon durumu değiştirilemedi.'
      setActionError(message)
    } finally {
      isTogglingMicRef.current = false
      setIsTogglingMic(false)
    }
  }, [localParticipant, onClearNotice, onSetDeafened, playCue])

  const handleToggleDeafen = useCallback(async () => {
    if (!isConnectedRef.current) return
    setActionError(null)
    onClearNotice()

    if (!isDeafenedRef.current) {
      micBeforeDeafenRef.current = isMicEnabledRef.current
      clearPttReleaseTimer()
      setIsPttActive(false)
      onSetDeafened(true)
      playCue(playDeafenOn)

      if (isMicEnabledRef.current) {
        try {
          await localParticipant.setMicrophoneEnabled(false)
        } catch (err) {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Mikrofon kapatılamadı.'
          setActionError(message)
        }
      }
      return
    }

    const shouldRestoreMic =
      talkModeRef.current === 'open' && micBeforeDeafenRef.current
    micBeforeDeafenRef.current = false
    onSetDeafened(false)
    playCue(playDeafenOff)

    if (shouldRestoreMic) {
      try {
        await localParticipant.setMicrophoneEnabled(true)
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Mikrofon yeniden açılamadı.'
        setActionError(message)
      }
    }
  }, [
    clearPttReleaseTimer,
    localParticipant,
    onClearNotice,
    onSetDeafened,
    playCue,
  ])

  const handleModeSwitchInRoom = useCallback(
    (nextMode: TalkMode) => {
      if (nextMode === talkModeRef.current) return
      clearPttReleaseTimer()
      setIsPttActive(false)
      onTalkModeChange(nextMode)

      if (!isConnectedRef.current) return

      if (nextMode === 'ptt') {
        if (isMicEnabledRef.current) {
          void localParticipant.setMicrophoneEnabled(false).catch(() => {})
        }
      } else if (!isDeafenedRef.current && !isMicEnabledRef.current) {
        void localParticipant.setMicrophoneEnabled(true).catch(() => {})
      }
    },
    [clearPttReleaseTimer, localParticipant, onTalkModeChange],
  )

  // Electron PTT & global susturma kısayolu yapılandırması
  useEffect(() => {
    const api = window.electronAPI
    if (!api) return

    if (!isConnected) {
      api.configurePtt({ enabled: false, key: pttKey })
      api.setGlobalMuteShortcut({
        enabled: false,
        accelerator: GLOBAL_MUTE_ACCELERATOR,
      })
      return
    }

    if (talkMode === 'ptt') {
      api.setGlobalMuteShortcut({
        enabled: false,
        accelerator: GLOBAL_MUTE_ACCELERATOR,
      })
      api.configurePtt({ enabled: true, key: pttKey })
    } else {
      api.configurePtt({ enabled: false, key: pttKey })
      api.setGlobalMuteShortcut({
        enabled: true,
        accelerator: GLOBAL_MUTE_ACCELERATOR,
      })
    }
  }, [isConnected, talkMode, pttKey])

  // Electron IPC olay dinleyicileri (PTT ve global sustur/aç)
  useEffect(() => {
    const api = window.electronAPI
    if (!api) return

    const unsubscribePtt = api.onPttState((pressed) => {
      if (talkModeRef.current !== 'ptt' || !isConnectedRef.current) return

      if (pressed) {
        if (isDeafenedRef.current) return
        clearPttReleaseTimer()
        setIsPttActive(true)
        if (!isMicEnabledRef.current) {
          void localParticipant.setMicrophoneEnabled(true).catch((err) => {
            setActionError(
              err instanceof Error && err.message
                ? err.message
                : 'Mikrofon açılamadı.',
            )
          })
          playCue(playMicOn)
        }
      } else {
        clearPttReleaseTimer()
        pttReleaseTimerRef.current = window.setTimeout(() => {
          pttReleaseTimerRef.current = null
          setIsPttActive(false)
          if (isMicEnabledRef.current) {
            void localParticipant.setMicrophoneEnabled(false).catch(() => {})
            playCue(playMicOff)
          }
        }, PTT_RELEASE_DELAY_MS)
      }
    })

    const unsubscribeMute = api.onToggleMute(() => {
      if (talkModeRef.current !== 'open' || !isConnectedRef.current) return
      void handleToggleMicrophone()
    })

    return () => {
      unsubscribePtt()
      unsubscribeMute()
    }
  }, [clearPttReleaseTimer, handleToggleMicrophone, localParticipant, playCue])

  // Odadan ayrılırken veya bileşen sökülürken PTT ve global kısayolu mutlaka kapat
  useEffect(() => {
    return () => {
      clearPttReleaseTimer()
      const api = window.electronAPI
      if (api) {
        api.configurePtt({ enabled: false, key: pttKeyRef.current })
        api.setGlobalMuteShortcut({
          enabled: false,
          accelerator: GLOBAL_MUTE_ACCELERATOR,
        })
      }
    }
  }, [clearPttReleaseTimer])

  const handleLeaveClick = () => {
    clearPttReleaseTimer()
    setIsPttActive(false)
    const api = window.electronAPI
    if (api) {
      api.configurePtt({ enabled: false, key: pttKeyRef.current })
      api.setGlobalMuteShortcut({
        enabled: false,
        accelerator: GLOBAL_MUTE_ACCELERATOR,
      })
    }
    void room.disconnect()
    onLeave()
  }

  const sortedParticipants = useMemo(() => {
    return [...participants].sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1
      const nameA = a.name?.trim() || a.identity
      const nameB = b.name?.trim() || b.identity
      return nameA.localeCompare(nameB, 'tr-TR')
    })
  }, [participants])

  const connectionLabel =
    connectionState === ConnectionState.Reconnecting ||
    connectionState === ConnectionState.SignalReconnecting
      ? 'Yeniden bağlanıyor...'
      : connectionState === ConnectionState.Connecting
        ? 'Bağlanıyor...'
        : null

  const activeError =
    actionError || notice || lastMicrophoneError?.message || null

  const pttActiveInElectron = talkMode === 'ptt' && isElectron && pttStatus.available
  const isMicButtonDisabled =
    isTogglingMic ||
    !isConnected ||
    (pttActiveInElectron && !isDeafened)

  const micButtonLabel = isDeafened
    ? 'Mikrofon Kapalı'
    : talkMode === 'ptt' && isPttActive
      ? 'Konuşuyor (PTT)'
      : isMicrophoneEnabled
        ? 'Mikrofon Açık'
        : 'Mikrofon Kapalı'

  return (
    <div className="room-layout">
      <header className="room-header">
        <div className="room-header-info">
          <div className="room-title-row">
            <span
              className={`connection-dot${isConnected ? ' connection-dot--live' : ' connection-dot--pending'}`}
              aria-hidden="true"
            />
            <h1 className="room-title">{roomName}</h1>
          </div>
          <p className="room-subtitle">
            <span>{participants.length} kişi odada</span>
            {connectionLabel && (
              <>
                <span className="subtitle-sep">•</span>
                <span>{connectionLabel}</span>
              </>
            )}
          </p>
        </div>

        <button type="button" className="btn-leave" onClick={handleLeaveClick}>
          <LeaveIcon />
          Odadan Ayrıl
        </button>
      </header>

      <main className="room-main">
        {activeError && (
          <div className="room-alert" role="alert">
            {activeError}
          </div>
        )}

        {sortedParticipants.length === 0 ? (
          <div className="room-empty">
            <p>Odaya bağlanılıyor...</p>
          </div>
        ) : (
          <section className="participants-grid" aria-label="Katılımcılar">
            {sortedParticipants.map((participant) => (
              <ParticipantCard
                key={participant.identity}
                participant={participant}
                isLocal={participant.isLocal}
                isLocalDeafened={isDeafened}
              />
            ))}
          </section>
        )}
      </main>

      <footer className="room-controls">
        <div className="controls-group">
          <button
            type="button"
            className={`btn-control btn-mic${isMicrophoneEnabled ? ' btn-mic--on' : ' btn-mic--off'}`}
            onClick={() => void handleToggleMicrophone()}
            disabled={isMicButtonDisabled}
            aria-pressed={isMicrophoneEnabled}
            title={
              pttActiveInElectron && !isDeafened
                ? `Bas-Konuş aktif — konuşmak için [${pttKey}] tuşuna basılı tut`
                : isDeafened
                  ? 'Kulaklığı ve mikrofonu aç'
                  : 'Mikrofonu aç / kapat'
            }
          >
            {isMicrophoneEnabled ? <MicOnIcon /> : <MicOffIcon />}
            <span>{micButtonLabel}</span>
          </button>

          <button
            type="button"
            className={`btn-control btn-deafen${isDeafened ? ' btn-deafen--on' : ''}`}
            onClick={() => void handleToggleDeafen()}
            disabled={!isConnected}
            aria-pressed={isDeafened}
            title={
              isDeafened
                ? 'Kulaklığı aç (gelen sesleri duy)'
                : 'Kulaklığı kapat (tüm sesleri sustur)'
            }
          >
            {isDeafened ? <HeadphonesOffIcon /> : <HeadphonesOnIcon />}
            <span>{isDeafened ? 'Kulaklık Kapalı' : 'Kulaklık'}</span>
          </button>

          <button
            type="button"
            className={`btn-control btn-settings${isSettingsOpen ? ' btn-settings--active' : ''}`}
            onClick={() => setIsSettingsOpen((prev) => !prev)}
            aria-expanded={isSettingsOpen}
          >
            <SettingsIcon />
            <span>Ayarlar</span>
          </button>
        </div>

        {talkMode === 'ptt' && (
          <div
            className={`ptt-pill${isPttActive && !isDeafened ? ' ptt-pill--active' : ''}${!isElectron || !pttStatus.available ? ' ptt-pill--inactive' : ''}`}
            title={
              !isElectron
                ? 'Global Bas-Konuş yalnızca Electron masaüstü uygulamasında çalışır'
                : !pttStatus.available
                  ? 'uiohook-napi yüklü değil'
                  : `Konuşmak için ${pttKey} tuşuna basılı tut`
            }
          >
            <span className="ptt-dot" aria-hidden="true" />
            <span>
              Bas-Konuş: <kbd>[{pttKey}]</kbd>
            </span>
            {!isElectron && (
              <span className="ptt-pill-note">(Tarayıcı)</span>
            )}
          </div>
        )}
      </footer>

      <AudioSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        audioInputDevices={audioInputDevices}
        activeAudioInputId={activeAudioInputId}
        onSelectAudioInput={handleSelectAudioInput}
        audioOutputDevices={audioOutputDevices}
        activeAudioOutputId={activeAudioOutputId}
        onSelectAudioOutput={handleSelectAudioOutput}
        talkMode={talkMode}
        onTalkModeChange={handleModeSwitchInRoom}
        pttKey={pttKey}
        onPttKeyChange={onPttKeyChange}
        availablePttKeys={
          pttStatus.keys.length > 0 ? pttStatus.keys : DEFAULT_PTT_KEYS
        }
        isElectron={isElectron}
        pttAvailable={pttStatus.available}
        soundEnabled={soundEnabled}
        onSoundEnabledChange={onSoundEnabledChange}
      />
    </div>
  )
}

export default function App() {
  const [username, setUsername] = useState<string>(loadSavedUsername)
  const [password, setPassword] = useState('')
  const [room, setRoom] = useState(DEFAULT_ROOM)
  const [isLoading, setIsLoading] = useState(false)
  const [isWakingUp, setIsWakingUp] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [roomNotice, setRoomNotice] = useState<string | null>(null)
  const [isDeafened, setIsDeafened] = useState(false)

  const [talkMode, setTalkMode] = useState<TalkMode>(loadSavedTalkMode)
  const [pttKey, setPttKey] = useState<PttKey>(loadSavedPttKey)
  const [soundEnabled, setSoundEnabled] = useState<boolean>(
    loadSavedSoundEnabled,
  )

  const isElectron = Boolean(window.electronAPI?.isElectron)
  const [pttStatus, setPttStatus] = useState<PttStatus>({
    available: false,
    keys: DEFAULT_PTT_KEYS,
  })

  const wakeTimerRef = useRef<number | null>(null)
  const manualLeaveRef = useRef(false)

  useEffect(() => {
    const api = window.electronAPI
    if (!api?.getPttStatus) return

    let active = true
    void api
      .getPttStatus()
      .then((status) => {
        if (!active || !status) return
        setPttStatus({
          available: Boolean(status.available),
          keys:
            Array.isArray(status.keys) && status.keys.length > 0
              ? status.keys
              : DEFAULT_PTT_KEYS,
        })
      })
      .catch(() => {
        if (!active) return
        setPttStatus({ available: false, keys: DEFAULT_PTT_KEYS })
      })

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    return () => {
      if (wakeTimerRef.current !== null) {
        window.clearTimeout(wakeTimerRef.current)
      }
    }
  }, [])

  const handleTalkModeChange = useCallback((mode: TalkMode) => {
    setTalkMode(mode)
    writeStorage(STORAGE_KEYS.talkMode, mode)
  }, [])

  const handlePttKeyChange = useCallback((key: PttKey) => {
    setPttKey(key)
    writeStorage(STORAGE_KEYS.pttKey, key)
  }, [])

  const handleSoundEnabledChange = useCallback((enabled: boolean) => {
    setSoundEnabled(enabled)
    writeStorage(STORAGE_KEYS.soundEnabled, String(enabled))
  }, [])

  const handleLeave = useCallback(() => {
    manualLeaveRef.current = true
    setIsDeafened(false)
    setRoomNotice(null)
    setSession(null)
  }, [])

  const handleDisconnected = useCallback(() => {
    setIsDeafened(false)
    setRoomNotice(null)
    setSession(null)
    if (!manualLeaveRef.current) {
      setError('Oda bağlantısı sonlandı. Tekrar bağlanabilirsin.')
    }
    manualLeaveRef.current = false
  }, [])

  const handleRoomError = useCallback((roomError: Error) => {
    setRoomNotice(roomError.message || 'Oda bağlantısında bir hata oluştu.')
  }, [])

  const handleMediaDeviceFailure = useCallback(() => {
    setRoomNotice(
      'Mikrofona erişilemedi. Mikrofon bağlantısını ve izinlerini kontrol et.',
    )
  }, [])

  const handleClearNotice = useCallback(() => {
    setRoomNotice(null)
  }, [])

  const handleConnect = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isLoading) return

    if (!API_URL) {
      setError(
        'Sunucu adresi (VITE_API_URL) tanımlı değil. desktop/.env dosyasını kontrol et.',
      )
      return
    }

    const trimmedUsername = username.trim()
    const trimmedRoom = room.trim() || DEFAULT_ROOM

    if (trimmedUsername) {
      writeStorage(STORAGE_KEYS.username, trimmedUsername)
    }

    setError(null)
    setRoomNotice(null)
    setIsDeafened(false)
    setIsLoading(true)
    setIsWakingUp(false)

    wakeTimerRef.current = window.setTimeout(() => {
      setIsWakingUp(true)
    }, 3000)

    try {
      const response = await fetch(`${API_URL}/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          username: trimmedUsername,
          password,
          room: trimmedRoom,
        }),
      })

      const data = (await response.json().catch(() => null)) as
        | TokenApiResponse
        | null

      if (!response.ok) {
        const message =
          typeof data?.detail === 'string' && data.detail.trim()
            ? data.detail
            : `Sunucu hatası (HTTP ${response.status}).`
        setError(message)
        return
      }

      if (!data?.token || !data?.url) {
        setError('Sunucudan geçersiz oturum bilgisi alındı.')
        return
      }

      manualLeaveRef.current = false
      setSession({
        token: data.token,
        url: data.url,
        room: data.room || trimmedRoom,
        identity: data.identity || trimmedUsername,
        initialAudio: talkMode === 'open',
      })
    } catch {
      setError(
        'Sunucuya ulaşılamadı. Sunucu adresini ve internet bağlantını kontrol et.',
      )
    } finally {
      if (wakeTimerRef.current !== null) {
        window.clearTimeout(wakeTimerRef.current)
        wakeTimerRef.current = null
      }
      setIsLoading(false)
      setIsWakingUp(false)
    }
  }

  if (session) {
    return (
      <LiveKitRoom
        className="room-shell"
        token={session.token}
        serverUrl={session.url}
        options={ROOM_OPTIONS}
        connect={true}
        audio={session.initialAudio}
        video={false}
        onDisconnected={handleDisconnected}
        onError={handleRoomError}
        onMediaDeviceFailure={handleMediaDeviceFailure}
      >
        <RoomAudioRenderer muted={isDeafened} />
        <VoiceRoomView
          roomName={session.room}
          notice={roomNotice}
          onClearNotice={handleClearNotice}
          onLeave={handleLeave}
          isDeafened={isDeafened}
          onSetDeafened={setIsDeafened}
          talkMode={talkMode}
          onTalkModeChange={handleTalkModeChange}
          pttKey={pttKey}
          onPttKeyChange={handlePttKeyChange}
          soundEnabled={soundEnabled}
          onSoundEnabledChange={handleSoundEnabledChange}
          isElectron={isElectron}
          pttStatus={pttStatus}
        />
      </LiveKitRoom>
    )
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-header">
          <div className="brand-badge" aria-hidden="true">
            <MicOnIcon />
          </div>
          <div>
            <h1 className="login-title">Ekip Ses</h1>
            <p className="login-subtitle">Sesli sohbet odasına bağlan</p>
          </div>
        </div>

        <form className="login-form" onSubmit={handleConnect}>
          <div className="form-field">
            <label htmlFor="username">Kullanıcı Adı</label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Adını gir (2-24 karakter)"
              autoComplete="username"
              autoFocus
              disabled={isLoading}
            />
          </div>

          <div className="form-field">
            <label htmlFor="password">Oda Şifresi</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Ortak oda şifresi"
              autoComplete="current-password"
              disabled={isLoading}
            />
          </div>

          <div className="form-field">
            <label htmlFor="room">Oda Adı</label>
            <input
              id="room"
              type="text"
              value={room}
              onChange={(event) => setRoom(event.target.value)}
              placeholder={DEFAULT_ROOM}
              disabled={isLoading}
            />
          </div>

          {isWakingUp && (
            <div className="form-info" role="status">
              <span className="spinner" aria-hidden="true" />
              <span>Sunucu uyandırılıyor, lütfen bekle...</span>
            </div>
          )}

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          <button type="submit" className="btn-connect" disabled={isLoading}>
            {isLoading ? 'Bağlanıyor...' : 'Bağlan'}
          </button>
        </form>
      </div>
    </div>
  )
}
