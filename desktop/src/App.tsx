import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import {
  LiveKitRoom,
  useConnectionState,
  useIsMuted,
  useLocalParticipant,
  useMediaDeviceSelect,
  useParticipants,
  useRoomContext,
  useTracks,
} from '@livekit/components-react'
import {
  ConnectionState,
  LocalAudioTrack,
  RoomEvent,
  Track,
  VideoQuality,
} from 'livekit-client'
import type {
  AudioCaptureOptions,
  LocalTrackPublication,
  Participant,
  RemoteParticipant,
  RemoteTrackPublication,
  RoomConnectOptions,
  RoomOptions,
  TrackPublishOptions,
} from 'livekit-client'
import appLogo from './assets/icon.png'
import ChatPanel from './components/ChatPanel'
import CustomAudioRenderer from './components/CustomAudioRenderer'
import ScreenPickerModal from './components/ScreenPickerModal'
import type { ScreenShareSelection } from './components/ScreenPickerModal'
import ScreenStage from './components/ScreenStage'
import { useInstantSpeaking, useLocalMicLevel } from './hooks/useInstantSpeaking'
import type { PttKey, PttStatus, UpdateStatus } from './types/electron'
import { MicGainProcessor } from './utils/micGainProcessor'
import {
  playDeafenOff,
  playDeafenOn,
  playMicOff,
  playMicOn,
  playStreamStart,
  playStreamStop,
  playStreamViewerJoin,
  playUserJoin,
  playUserLeave,
} from './utils/sounds'
import './App.css'

const API_URL = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
const DEFAULT_ROOM = 'ana-oda'
const GLOBAL_MUTE_ACCELERATOR = 'CommandOrControl+Shift+M'
const PTT_RELEASE_DELAY_MS = 200
const STREAM_VIEWERS_TOPIC = 'stream-viewers'
const SCREEN_AUDIO_FALLBACK_WARNING =
  'Windows sistem sesi bu ses aygıtıyla başlatılamadı (7.1 uzamsal ses, Bluetooth veya pasif çıkış cihazı kaynaklı olabilir). Ekran paylaşımı sessiz başlatıldı.'

const ECHO_PROTECTED_SCREEN_AUDIO = {
  echoCancellation: true,
  noiseSuppression: false,
  autoGainControl: false,
  restrictOwnAudio: true,
} as unknown as AudioCaptureOptions

const STORAGE_KEYS = {
  username: 'ekip-ses:username',
  room: 'sesli_sohbet_last_room',
  roomPassword: 'sesli_sohbet_room_password',
  recentRooms: 'sesli_sohbet_recent_rooms',
  audioInputId: 'ekip-ses:audioInputId',
  audioOutputId: 'ekip-ses:audioOutputId',
  talkMode: 'ekip-ses:talkMode',
  pttKey: 'ekip-ses:pttKey',
  soundEnabled: 'ekip-ses:soundEnabled',
  micVolume: 'ekip-ses:micVolume',
  participantVolumes: 'ekip-ses:participantVolumes',
  screenAudioVolume: 'ekip-ses:screenAudioVolume',
} as const

const MAX_RECENT_ROOMS = 5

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
  adaptiveStream: false,
  dynacast: false,
  audioCaptureDefaults: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
  publishDefaults: {
    videoCodec: 'h264',
    backupCodec: false,
    simulcast: false,
    degradationPreference: 'maintain-framerate',
    screenShareEncoding: {
      maxBitrate: 7_500_000,
      maxFramerate: 60,
    },
  },
}

const MIC_VOLUME_MIN = 0
const MIC_VOLUME_MAX = 200

const CONNECT_OPTIONS: RoomConnectOptions = {
  autoSubscribe: false,
}

type TalkMode = 'open' | 'ptt'

type StreamViewerMessage =
  | { type: 'watch'; targetIdentity: string | null }
  | { type: 'sync-request' }
  | {
      type: 'stream-watch-start'
      streamerIdentity: string
      viewerIdentity: string
      viewerName: string
    }
  | {
      type: 'stream-watch-stop'
      streamerIdentity: string
      viewerIdentity: string
    }

interface StreamViewerToast {
  id: string
  text: string
}

interface RecentRoom {
  room: string
  password: string
}

interface SessionInfo {
  token: string
  url: string
  room: string
  password: string
  identity: string
  initialAudio: boolean
}

interface TokenApiResponse {
  token?: string
  url?: string
  wsUrl?: string
  room?: string
  identity?: string
  detail?: string | Array<{ msg?: string }>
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

function loadSavedRoom(): string {
  return readStorage(STORAGE_KEYS.room) ?? DEFAULT_ROOM
}

function loadSavedPassword(): string {
  return readStorage(STORAGE_KEYS.roomPassword) ?? ''
}

function loadSavedRecentRooms(): RecentRoom[] {
  const saved = readStorage(STORAGE_KEYS.recentRooms)
  if (!saved) return []
  try {
    const parsed = JSON.parse(saved) as unknown
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const valid: RecentRoom[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const candidate = item as { room?: unknown; password?: unknown }
      if (typeof candidate.room !== 'string') continue
      const trimmedRoom = candidate.room.trim()
      if (!trimmedRoom) continue
      const normalized = trimmedRoom.toLowerCase()
      if (seen.has(normalized)) continue
      seen.add(normalized)
      valid.push({
        room: trimmedRoom,
        password: typeof candidate.password === 'string' ? candidate.password : '',
      })
      if (valid.length >= MAX_RECENT_ROOMS) break
    }
    return valid
  } catch {
    return []
  }
}

function mergeRecentRooms(
  existing: RecentRoom[],
  roomName: string,
  roomPassword: string,
): RecentRoom[] {
  const trimmed = roomName.trim()
  if (!trimmed) return existing
  const normalized = trimmed.toLowerCase()
  const filtered = existing.filter(
    (entry) => entry.room.trim().toLowerCase() !== normalized,
  )
  return [{ room: trimmed, password: roomPassword }, ...filtered].slice(
    0,
    MAX_RECENT_ROOMS,
  )
}

function extractErrorDetail(
  data: TokenApiResponse | null,
  statusCode: number,
): string {
  if (typeof data?.detail === 'string' && data.detail.trim()) {
    return data.detail.trim()
  }
  if (Array.isArray(data?.detail) && data.detail.length > 0) {
    const first = data.detail[0]
    if (first && typeof first.msg === 'string' && first.msg.trim()) {
      return first.msg.trim()
    }
  }
  return `Sunucu hatası (HTTP ${statusCode}).`
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback kopyalama yöntemini dene
  }
  try {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.focus()
    textarea.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(textarea)
    return ok
  } catch {
    return false
  }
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

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

function getSliderFillPercent(value: number, min: number, max: number): number {
  if (max <= min || !Number.isFinite(value)) return 0
  const percent = ((value - min) / (max - min)) * 100
  return Math.min(100, Math.max(0, percent))
}

function requestHighScreenQuality(
  publication: RemoteTrackPublication,
  track?: unknown,
): void {
  if (publication.source !== Track.Source.ScreenShare) return
  if (typeof publication.setVideoQuality === 'function') {
    publication.setVideoQuality(VideoQuality.HIGH)
  }
  if (
    track &&
    typeof track === 'object' &&
    'setVideoQuality' in track &&
    typeof (track as { setVideoQuality?: (q: VideoQuality) => void })
      .setVideoQuality === 'function'
  ) {
    ;(track as { setVideoQuality: (q: VideoQuality) => void }).setVideoQuality(
      VideoQuality.HIGH,
    )
  }
}

function loadSavedMicVolume(): number {
  const saved = readStorage(STORAGE_KEYS.micVolume)
  if (saved === null) return 100
  const parsed = Number(saved)
  return Number.isFinite(parsed)
    ? clampNumber(parsed, MIC_VOLUME_MIN, MIC_VOLUME_MAX)
    : 100
}

function loadSavedScreenAudioVolume(): number {
  const saved = readStorage(STORAGE_KEYS.screenAudioVolume)
  if (saved === null) return 100
  const parsed = Number(saved)
  return Number.isFinite(parsed) ? clampNumber(parsed, 0, 100) : 100
}

function loadSavedParticipantVolumes(): Record<string, number> {
  const saved = readStorage(STORAGE_KEYS.participantVolumes)
  if (!saved) return {}
  try {
    const parsed = JSON.parse(saved) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const clean: Record<string, number> = {}
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        clean[key] = clampNumber(val, 0, 100)
      }
    }
    return clean
  } catch {
    return {}
  }
}

function getParticipantVolumeKey(participant: Participant): string {
  return (participant.name || participant.identity).trim().toLowerCase()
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

function ScreenShareIcon() {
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
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <line x1="8" x2="16" y1="21" y2="21" />
      <line x1="12" x2="12" y1="17" y2="21" />
    </svg>
  )
}

function ChatIcon() {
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
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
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

function VolumeOnIcon() {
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
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  )
}

function EyeIcon() {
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
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function CopyIcon() {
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
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  )
}

function CheckIcon() {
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
      <polyline points="20 6 9 17 4 12" />
    </svg>
  )
}

function VolumeMutedIcon() {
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
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <line x1="23" x2="17" y1="9" y2="15" />
      <line x1="17" x2="23" y1="9" y2="15" />
    </svg>
  )
}

interface ParticipantCardProps {
  participant: Participant
  isLocal: boolean
  isLocalDeafened: boolean
  hasScreenShare: boolean
  screenViewers: string[]
  isWatchingThis: boolean
  compact: boolean
  userVolume: number
  micVolume: number
  onUserVolumeChange: (volumeKey: string, volume: number) => void
  onToggleUserLocalMute: (volumeKey: string) => void
  onMicVolumeChange: (volume: number) => void
  onToggleWatch: (identity: string) => void
}

function ParticipantCard({
  participant,
  isLocal,
  isLocalDeafened,
  hasScreenShare,
  screenViewers,
  isWatchingThis,
  compact,
  userVolume,
  micVolume,
  onUserVolumeChange,
  onToggleUserLocalMute,
  onMicVolumeChange,
  onToggleWatch,
}: ParticipantCardProps) {
  const isMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
  })
  const isSpeakingActive = useInstantSpeaking(participant, isMuted)

  const displayName = participant.name?.trim() || participant.identity
  const volumeKey = getParticipantVolumeKey(participant)
  const initials = getInitials(displayName)
  const showDeafened = isLocal && isLocalDeafened
  const viewersTooltip =
    screenViewers.length > 0
      ? `İzleyenler: ${screenViewers.join(', ')}`
      : 'Henüz izleyen yok'

  const remoteSliderStyle = {
    '--slider-fill': `${getSliderFillPercent(userVolume, 0, 100)}%`,
  } as CSSProperties

  const micSliderStyle = {
    '--slider-fill': `${getSliderFillPercent(micVolume, MIC_VOLUME_MIN, MIC_VOLUME_MAX)}%`,
  } as CSSProperties

  return (
    <article
      className={`participant-card${isSpeakingActive ? ' participant-card--speaking' : ''}${compact ? ' participant-card--compact' : ''}`}
    >
      {hasScreenShare && (
        <div className="card-live-group">
          <span
            className="viewer-count-badge"
            title={viewersTooltip}
            aria-label={viewersTooltip}
          >
            <EyeIcon />
            <span>{screenViewers.length}</span>
          </span>
          <span className="live-badge" aria-label="Canlı ekran paylaşımı">
            CANLI
          </span>
        </div>
      )}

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

        {hasScreenShare && !isLocal && (
          <button
            type="button"
            className={`btn-watch${isWatchingThis ? ' btn-watch--active' : ''}`}
            onClick={() => onToggleWatch(participant.identity)}
          >
            <ScreenShareIcon />
            <span>{isWatchingThis ? 'İzleniyor' : 'Yayını İzle'}</span>
          </button>
        )}

        {!isLocal ? (
          <div className="card-volume-row">
            <button
              type="button"
              className={`btn-volume-icon${userVolume === 0 ? ' btn-volume-icon--muted' : ''}`}
              onClick={() => onToggleUserLocalMute(volumeKey)}
              title={
                userVolume === 0
                  ? `${displayName} sesini aç`
                  : `${displayName} sesini kendin için sustur`
              }
              aria-label={
                userVolume === 0
                  ? `${displayName} sesini aç`
                  : `${displayName} sesini sustur`
              }
            >
              {userVolume === 0 ? <VolumeMutedIcon /> : <VolumeOnIcon />}
            </button>
            <input
              type="range"
              className="volume-slider"
              min={0}
              max={100}
              step={1}
              value={userVolume}
              style={remoteSliderStyle}
              onChange={(event) =>
                onUserVolumeChange(volumeKey, Number(event.target.value))
              }
              aria-label={`${displayName} ses seviyesi`}
            />
            <button
              type="button"
              className={`btn-volume-pct${userVolume === 0 ? ' btn-volume-pct--muted' : ''}`}
              onClick={() => onToggleUserLocalMute(volumeKey)}
              title={
                userVolume === 0 ? 'Önceki sese dön' : 'Tek tıkla sustur (%0)'
              }
            >
              %{userVolume}
            </button>
          </div>
        ) : !compact ? (
          <div className="card-volume-row" title="Kendi mikrofon giriş seviyen">
            <button
              type="button"
              className={`btn-volume-icon${micVolume === 0 ? ' btn-volume-icon--muted' : ''}`}
              onClick={() => onMicVolumeChange(100)}
              title="Mikrofon seviyesini %100 yap"
              aria-label="Mikrofon seviyesini %100 yap"
            >
              <MicOnIcon />
            </button>
            <input
              type="range"
              className="volume-slider volume-slider--mic"
              min={MIC_VOLUME_MIN}
              max={MIC_VOLUME_MAX}
              step={1}
              value={micVolume}
              style={micSliderStyle}
              onChange={(event) =>
                onMicVolumeChange(Number(event.target.value))
              }
              aria-label="Kendi mikrofon seviyen"
            />
            <button
              type="button"
              className={`btn-volume-pct${micVolume > 100 ? ' btn-volume-pct--boost' : micVolume === 0 ? ' btn-volume-pct--muted' : ''}`}
              onClick={() => onMicVolumeChange(100)}
              title="Mikrofon seviyesini %100'e sıfırla"
            >
              %{micVolume}
            </button>
          </div>
        ) : null}
      </div>
    </article>
  )
}

interface AudioSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  localParticipant: Participant
  isLocalMicMuted: boolean
  audioInputDevices: MediaDeviceInfo[]
  activeAudioInputId: string
  onSelectAudioInput: (deviceId: string) => void
  micVolume: number
  onMicVolumeChange: (volume: number) => void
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
  appVersion: string
  isCheckingForUpdates: boolean
  updateCheckFeedback: string | null
  onCheckForUpdates: () => void
}

function AudioSettingsModal({
  isOpen,
  onClose,
  localParticipant,
  isLocalMicMuted,
  audioInputDevices,
  activeAudioInputId,
  onSelectAudioInput,
  micVolume,
  onMicVolumeChange,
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
  appVersion,
  isCheckingForUpdates,
  updateCheckFeedback,
  onCheckForUpdates,
}: AudioSettingsModalProps) {
  const liveMicLevel = useLocalMicLevel(
    localParticipant,
    isOpen,
    isLocalMicMuted,
  )
  const micGainFillPercent = getSliderFillPercent(
    micVolume,
    MIC_VOLUME_MIN,
    MIC_VOLUME_MAX,
  )
  const micMidpointPercent = getSliderFillPercent(
    100,
    MIC_VOLUME_MIN,
    MIC_VOLUME_MAX,
  )
  const liveMicFillPercent = getSliderFillPercent(liveMicLevel, 0, 100)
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
            <div className="settings-slider-header">
              <label htmlFor="mic-volume-slider">Mikrofon Seviyesi</label>
              {micVolume !== 100 && (
                <button
                  type="button"
                  className="btn-reset-gain"
                  onClick={() => onMicVolumeChange(100)}
                >
                  %100 Sıfırla
                </button>
              )}
            </div>
            <div className="settings-slider-row">
              <input
                id="mic-volume-slider"
                type="range"
                className="volume-slider volume-slider--mic volume-slider--settings"
                min={MIC_VOLUME_MIN}
                max={MIC_VOLUME_MAX}
                step={1}
                value={micVolume}
                style={
                  {
                    '--slider-fill': `${micGainFillPercent}%`,
                  } as CSSProperties
                }
                onChange={(event) =>
                  onMicVolumeChange(Number(event.target.value))
                }
              />
              <span
                className={`settings-slider-value${micVolume > 100 ? ' settings-slider-value--boost' : micVolume === 0 ? ' settings-slider-value--muted' : ''}`}
              >
                %{micVolume}
              </span>
            </div>
            <div className="settings-range-marks-wrap" aria-hidden="true">
              <div className="settings-range-marks">
                <span className="settings-range-mark settings-range-mark--start">
                  %{MIC_VOLUME_MIN}
                </span>
                <span
                  className="settings-range-mark settings-range-mark--mid"
                  style={{ left: `${micMidpointPercent}%` }}
                >
                  %100
                </span>
                <span className="settings-range-mark settings-range-mark--end">
                  %{MIC_VOLUME_MAX}
                </span>
              </div>
            </div>
          </div>

          <div className="settings-field">
            <div className="settings-slider-header">
              <span className="settings-label">Canlı Mikrofon Seviyesi</span>
              {isLocalMicMuted && (
                <span className="settings-note-muted">Mikrofon kapalı</span>
              )}
            </div>
            <div className="settings-slider-row">
              <div
                className="settings-level-track"
                role="progressbar"
                aria-label="Canlı mikrofon giriş seviyesi"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={liveMicLevel}
              >
                <div
                  className="settings-level-fill"
                  style={{ width: `${liveMicFillPercent}%` }}
                />
              </div>
              <span className="settings-slider-value">%{liveMicLevel}</span>
            </div>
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
            <div
              className="mode-toggle"
              role="radiogroup"
              aria-label="Konuşma Modu"
            >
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
                Mikrofon, kulaklık ve sohbet bildirimlerinde hafif uyarı sesi
                çal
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

          {(appVersion || isElectron) && (
            <div className="settings-version">
              <div className="settings-version-row">
                {appVersion && (
                  <span aria-label="Uygulama sürümü">Sürüm: v{appVersion}</span>
                )}
                {isElectron && (
                  <button
                    type="button"
                    className="btn-check-updates"
                    onClick={onCheckForUpdates}
                    disabled={isCheckingForUpdates}
                  >
                    {isCheckingForUpdates
                      ? 'Kontrol ediliyor...'
                      : 'Güncelleme Kontrol Et'}
                  </button>
                )}
              </div>
              {updateCheckFeedback && (
                <span className="settings-update-feedback" role="status">
                  {updateCheckFeedback}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

interface VoiceRoomViewProps {
  roomName: string
  roomPassword: string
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
  micVolume: number
  onMicVolumeChange: (volume: number) => void
  participantVolumes: Record<string, number>
  onUserVolumeChange: (volumeKey: string, volume: number) => void
  onToggleUserLocalMute: (volumeKey: string) => void
  screenAudioVolume: number
  onScreenAudioVolumeChange: (volume: number) => void
  isElectron: boolean
  pttStatus: PttStatus
  appVersion: string
  isCheckingForUpdates: boolean
  updateCheckFeedback: string | null
  onCheckForUpdates: () => void
}

function VoiceRoomView({
  roomName,
  roomPassword,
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
  micVolume,
  onMicVolumeChange,
  participantVolumes,
  onUserVolumeChange,
  onToggleUserLocalMute,
  screenAudioVolume,
  onScreenAudioVolumeChange,
  isElectron,
  pttStatus,
  appVersion,
  isCheckingForUpdates,
  updateCheckFeedback,
  onCheckForUpdates,
}: VoiceRoomViewProps) {
  const room = useRoomContext()
  const participants = useParticipants()
  const {
    localParticipant,
    isMicrophoneEnabled,
    isScreenShareEnabled,
    microphoneTrack,
    lastMicrophoneError,
  } = useLocalParticipant()
  const connectionState = useConnectionState()
  const allScreenShareTracks = useTracks([Track.Source.ScreenShare], {
    onlySubscribed: false,
  })

  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isScreenPickerOpen, setIsScreenPickerOpen] = useState(false)
  const [isChatOpen, setIsChatOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const [watchingIdentity, setWatchingIdentity] = useState<string | null>(null)
  const [viewersByWatcher, setViewersByWatcher] = useState<
    Record<string, string>
  >({})
  const [isTogglingMic, setIsTogglingMic] = useState(false)
  const [isTogglingScreen, setIsTogglingScreen] = useState(false)
  const [isPttActive, setIsPttActive] = useState(false)
  const [inviteCopied, setInviteCopied] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [screenShareWarning, setScreenShareWarning] = useState<string | null>(
    null,
  )
  const [viewerToasts, setViewerToasts] = useState<StreamViewerToast[]>([])

  const copyFeedbackTimerRef = useRef<number | null>(null)
  const viewerToastTimersRef = useRef<Map<string, number>>(new Map())
  const viewerToastSeqRef = useRef(0)

  const showStreamViewerToast = useCallback((viewerName: string) => {
    const id = `viewer-toast-${Date.now()}-${viewerToastSeqRef.current++}`
    const text = `${viewerName} yayınına katıldı`

    setViewerToasts((prev) => [...prev.slice(-2), { id, text }])

    const timerId = window.setTimeout(() => {
      viewerToastTimersRef.current.delete(id)
      setViewerToasts((prev) => prev.filter((item) => item.id !== id))
    }, 3000)
    viewerToastTimersRef.current.set(id, timerId)
  }, [])

  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current)
      }
    }
  }, [])

  const handleCopyInvite = useCallback(async () => {
    const inviteText = `Oda: ${roomName} | Şifre: ${roomPassword}`
    const copied = await copyToClipboard(inviteText)
    if (!copied) {
      setActionError('Oda bilgileri panoya kopyalanamadı.')
      return
    }
    setInviteCopied(true)
    if (copyFeedbackTimerRef.current !== null) {
      window.clearTimeout(copyFeedbackTimerRef.current)
    }
    copyFeedbackTimerRef.current = window.setTimeout(() => {
      copyFeedbackTimerRef.current = null
      setInviteCopied(false)
    }, 2000)
  }, [roomName, roomPassword])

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

  // Güncel state değerlerini IPC callback'leri, oda event'leri ve zamanlayıcılar için ref'lerde tut
  const micBeforeDeafenRef = useRef(false)
  const pttReleaseTimerRef = useRef<number | null>(null)
  const appliedInputRef = useRef(false)
  const appliedOutputRef = useRef(false)
  const isTogglingMicRef = useRef(false)
  const watchingIdentityRef = useRef<string | null>(null)
  const micProcessorRef = useRef<MicGainProcessor | null>(null)
  const attachedMicTrackRef = useRef<LocalAudioTrack | null>(null)
  const attachingMicTrackRef = useRef<LocalAudioTrack | null>(null)
  const hasPlayedLocalJoinRef = useRef(false)
  const hasSentInitialSyncRef = useRef(false)
  const isLeavingRef = useRef(false)
  const activeStreamViewersRef = useRef<Set<string>>(new Set())

  const isConnectedRef = useRef(isConnected)
  const isDeafenedRef = useRef(isDeafened)
  const isMicEnabledRef = useRef(isMicrophoneEnabled)
  const isScreenShareEnabledRef = useRef(isScreenShareEnabled)
  const talkModeRef = useRef(talkMode)
  const pttKeyRef = useRef(pttKey)
  const soundEnabledRef = useRef(soundEnabled)
  const micVolumeRef = useRef(micVolume)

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
    isScreenShareEnabledRef.current = isScreenShareEnabled
    if (!isScreenShareEnabled) {
      activeStreamViewersRef.current.clear()
    }
  }, [isScreenShareEnabled])
  useEffect(() => {
    talkModeRef.current = talkMode
  }, [talkMode])
  useEffect(() => {
    pttKeyRef.current = pttKey
  }, [pttKey])
  useEffect(() => {
    soundEnabledRef.current = soundEnabled
  }, [soundEnabled])
  useEffect(() => {
    micVolumeRef.current = micVolume
    micProcessorRef.current?.setGain(micVolume / 100)
  }, [micVolume])

  const attachMicGainProcessor = useCallback(async (track: LocalAudioTrack) => {
    if (
      attachedMicTrackRef.current === track ||
      attachingMicTrackRef.current === track
    ) {
      return
    }
    attachingMicTrackRef.current = track
    const processor = new MicGainProcessor(micVolumeRef.current / 100)
    try {
      await track.setProcessor(processor)
      attachedMicTrackRef.current = track
      micProcessorRef.current = processor
      processor.setGain(micVolumeRef.current / 100)
    } catch {
      // Track erken durduysa veya audioContext henüz hazır değilse sessizce geç
    } finally {
      if (attachingMicTrackRef.current === track) {
        attachingMicTrackRef.current = null
      }
    }
  }, [])

  // Yerel mikrofon track'i açıldığında veya değiştiğinde MicGainProcessor bağla
  useEffect(() => {
    const track = microphoneTrack?.track
    if (track instanceof LocalAudioTrack) {
      void attachMicGainProcessor(track)
    }
  }, [microphoneTrack, attachMicGainProcessor])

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

  // Belirli bir uzak katılımcının ekran paylaşımı + ekran sesi aboneliklerini yönet
  const setParticipantScreenSubscription = useCallback(
    (targetIdentity: string, subscribed: boolean) => {
      const remote = room.remoteParticipants.get(targetIdentity)
      if (!remote) return
      for (const publication of remote.trackPublications.values()) {
        if (
          publication.source === Track.Source.ScreenShare ||
          publication.source === Track.Source.ScreenShareAudio
        ) {
          publication.setSubscribed(subscribed)
          if (subscribed && publication.source === Track.Source.ScreenShare) {
            requestHighScreenQuality(publication, publication.track)
          }
        }
      }
    },
    [room],
  )

  const removeStreamerViewers = useCallback((streamerIdentity: string) => {
    setViewersByWatcher((prev) => {
      let changed = false
      const next: Record<string, string> = {}
      for (const [watcherId, targetId] of Object.entries(prev)) {
        if (targetId === streamerIdentity) {
          changed = true
        } else {
          next[watcherId] = targetId
        }
      }
      return changed ? next : prev
    })
  }, [])

  const removeParticipantFromViewers = useCallback(
    (participantIdentity: string) => {
      setViewersByWatcher((prev) => {
        let changed = false
        const next: Record<string, string> = {}
        for (const [watcherId, targetId] of Object.entries(prev)) {
          if (
            watcherId === participantIdentity ||
            targetId === participantIdentity
          ) {
            changed = true
          } else {
            next[watcherId] = targetId
          }
        }
        return changed ? next : prev
      })
    },
    [],
  )

  const broadcastWatchState = useCallback(
    (targetIdentity: string | null) => {
      const localId = room.localParticipant.identity
      if (localId) {
        setViewersByWatcher((prev) => {
          if (targetIdentity) {
            if (prev[localId] === targetIdentity) return prev
            return { ...prev, [localId]: targetIdentity }
          }
          if (!(localId in prev)) return prev
          const next = { ...prev }
          delete next[localId]
          return next
        })
      }

      if (room.state !== ConnectionState.Connected) return

      const payload = new TextEncoder().encode(
        JSON.stringify({ type: 'watch', targetIdentity }),
      )
      void room.localParticipant
        .publishData(payload, {
          reliable: true,
          topic: STREAM_VIEWERS_TOPIC,
        })
        .catch(() => {})
    },
    [room],
  )

  const sendViewerSyncRequest = useCallback(() => {
    if (room.state !== ConnectionState.Connected) return
    const payload = new TextEncoder().encode(
      JSON.stringify({ type: 'sync-request' }),
    )
    void room.localParticipant
      .publishData(payload, {
        reliable: true,
        topic: STREAM_VIEWERS_TOPIC,
      })
      .catch(() => {})
  }, [room])

  const sendStreamWatchStart = useCallback(
    (streamerIdentity: string) => {
      const viewerIdentity = room.localParticipant.identity
      if (
        room.state !== ConnectionState.Connected ||
        !streamerIdentity ||
        !viewerIdentity ||
        streamerIdentity === viewerIdentity
      ) {
        return
      }
      const viewerName =
        room.localParticipant.name?.trim() || viewerIdentity
      const payload = new TextEncoder().encode(
        JSON.stringify({
          type: 'stream-watch-start',
          streamerIdentity,
          viewerIdentity,
          viewerName,
        }),
      )
      void room.localParticipant
        .publishData(payload, {
          reliable: true,
          destinationIdentities: [streamerIdentity],
          topic: STREAM_VIEWERS_TOPIC,
        })
        .catch(() => {})
    },
    [room],
  )

  const sendStreamWatchStop = useCallback(
    (streamerIdentity: string) => {
      const viewerIdentity = room.localParticipant.identity
      if (
        room.state !== ConnectionState.Connected ||
        !streamerIdentity ||
        !viewerIdentity ||
        streamerIdentity === viewerIdentity
      ) {
        return
      }
      const payload = new TextEncoder().encode(
        JSON.stringify({
          type: 'stream-watch-stop',
          streamerIdentity,
          viewerIdentity,
        }),
      )
      void room.localParticipant
        .publishData(payload, {
          reliable: true,
          destinationIdentities: [streamerIdentity],
          topic: STREAM_VIEWERS_TOPIC,
        })
        .catch(() => {})
    },
    [room],
  )

  // Kota dostu abonelik, giriş/çıkış + ekran yayını bildirim sesleri ve anlık izleyici takibi
  useEffect(() => {
    const syncSubscriptions = () => {
      for (const remote of room.remoteParticipants.values()) {
        for (const publication of remote.trackPublications.values()) {
          if (publication.source === Track.Source.Microphone) {
            publication.setSubscribed(true)
          } else if (
            (publication.source === Track.Source.ScreenShare ||
              publication.source === Track.Source.ScreenShareAudio) &&
            remote.identity === watchingIdentityRef.current
          ) {
            publication.setSubscribed(true)
            if (publication.source === Track.Source.ScreenShare) {
              requestHighScreenQuality(publication, publication.track)
            }
          }
        }
      }
    }

    const handleTrackSubscribed = (
      track: unknown,
      publication: RemoteTrackPublication,
    ) => {
      if (publication.source === Track.Source.ScreenShare) {
        requestHighScreenQuality(publication, track)
      }
    }

    const handleTrackPublished = (
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (publication.source === Track.Source.Microphone) {
        publication.setSubscribed(true)
        return
      }
      if (publication.source === Track.Source.ScreenShare) {
        if (participant.identity === watchingIdentityRef.current) {
          publication.setSubscribed(true)
          requestHighScreenQuality(publication, publication.track)
        }
        if (
          !participant.isLocal &&
          !isLeavingRef.current &&
          !isDeafenedRef.current
        ) {
          playCue(playStreamStart)
        }
        return
      }
      if (
        publication.source === Track.Source.ScreenShareAudio &&
        participant.identity === watchingIdentityRef.current
      ) {
        publication.setSubscribed(true)
      }
    }

    const handleTrackUnpublished = (
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (publication.source === Track.Source.ScreenShare) {
        removeStreamerViewers(participant.identity)
        if (participant.identity === watchingIdentityRef.current) {
          watchingIdentityRef.current = null
          setWatchingIdentity(null)
        }
        if (
          !participant.isLocal &&
          !isLeavingRef.current &&
          !isDeafenedRef.current
        ) {
          playCue(playStreamStop)
        }
      }
    }

    const handleConnected = () => {
      syncSubscriptions()
      if (!hasPlayedLocalJoinRef.current) {
        hasPlayedLocalJoinRef.current = true
        playCue(playUserJoin)
      }
      if (!hasSentInitialSyncRef.current) {
        hasSentInitialSyncRef.current = true
        sendViewerSyncRequest()
      }
    }

    const handleParticipantConnected = (participant: RemoteParticipant) => {
      if (
        !participant.isLocal &&
        hasPlayedLocalJoinRef.current &&
        !isLeavingRef.current &&
        !isDeafenedRef.current
      ) {
        playCue(playUserJoin)
      }
      if (!participant.isLocal && !isLeavingRef.current) {
        sendViewerSyncRequest()
      }
    }

    const handleParticipantDisconnected = (participant: RemoteParticipant) => {
      activeStreamViewersRef.current.delete(participant.identity)
      removeParticipantFromViewers(participant.identity)
      if (participant.identity === watchingIdentityRef.current) {
        watchingIdentityRef.current = null
        setWatchingIdentity(null)
      }
      if (
        !participant.isLocal &&
        !isLeavingRef.current &&
        !isDeafenedRef.current
      ) {
        playCue(playUserLeave)
      }
    }

    const handleLocalTrackPublished = (publication: LocalTrackPublication) => {
      if (
        publication.source === Track.Source.Microphone &&
        publication.track instanceof LocalAudioTrack
      ) {
        void attachMicGainProcessor(publication.track)
        return
      }
      if (publication.source === Track.Source.ScreenShare) {
        activeStreamViewersRef.current.clear()
        playCue(playStreamStart)
      }
    }

    const handleLocalTrackUnpublished = (
      publication: LocalTrackPublication,
    ) => {
      if (
        publication.source === Track.Source.Microphone &&
        publication.track === attachedMicTrackRef.current
      ) {
        attachedMicTrackRef.current = null
        micProcessorRef.current = null
      }
      if (publication.source === Track.Source.ScreenShare) {
        activeStreamViewersRef.current.clear()
        setScreenShareWarning(null)
        removeStreamerViewers(room.localParticipant.identity)
        if (!isLeavingRef.current) {
          playCue(playStreamStop)
        }
      }
    }

    const handleDataReceived = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic && topic !== STREAM_VIEWERS_TOPIC) return

      let parsed: StreamViewerMessage | null = null
      try {
        const text = new TextDecoder().decode(payload)
        parsed = JSON.parse(text) as StreamViewerMessage
      } catch {
        return
      }

      if (!parsed || typeof parsed !== 'object') return

      if (parsed.type === 'stream-watch-start') {
        const localId = room.localParticipant.identity
        const hasActiveLocalStream =
          isScreenShareEnabledRef.current ||
          Boolean(
            room.localParticipant.getTrackPublication(Track.Source.ScreenShare)
              ?.track,
          )
        if (!localId || !hasActiveLocalStream) return
        if (parsed.streamerIdentity !== localId) return

        const viewerIdentity =
          (typeof parsed.viewerIdentity === 'string' &&
            parsed.viewerIdentity.trim()) ||
          participant?.identity ||
          ''
        if (
          !viewerIdentity ||
          viewerIdentity === localId ||
          participant?.isLocal ||
          participant?.identity === localId
        ) {
          return
        }

        if (activeStreamViewersRef.current.has(viewerIdentity)) {
          return
        }

        activeStreamViewersRef.current.add(viewerIdentity)
        const viewerName =
          (typeof parsed.viewerName === 'string' && parsed.viewerName.trim()) ||
          participant?.name?.trim() ||
          viewerIdentity
        showStreamViewerToast(viewerName)

        if (!isLeavingRef.current && !isDeafenedRef.current) {
          playCue(playStreamViewerJoin)
        }
        return
      }

      if (parsed.type === 'stream-watch-stop') {
        const localId = room.localParticipant.identity
        if (!localId || parsed.streamerIdentity !== localId) return
        const viewerIdentity =
          (typeof parsed.viewerIdentity === 'string' &&
            parsed.viewerIdentity.trim()) ||
          participant?.identity ||
          ''
        if (viewerIdentity) {
          activeStreamViewersRef.current.delete(viewerIdentity)
        }
        return
      }

      if (parsed.type === 'watch') {
        const senderIdentity = participant?.identity
        if (!senderIdentity) return
        const target =
          typeof parsed.targetIdentity === 'string' && parsed.targetIdentity
            ? parsed.targetIdentity
            : null
        setViewersByWatcher((prev) => {
          if (target) {
            if (prev[senderIdentity] === target) return prev
            return { ...prev, [senderIdentity]: target }
          }
          if (!(senderIdentity in prev)) return prev
          const next = { ...prev }
          delete next[senderIdentity]
          return next
        })
        return
      }

      if (parsed.type === 'sync-request') {
        const currentTarget = watchingIdentityRef.current
        if (currentTarget) {
          broadcastWatchState(currentTarget)
        }
      }
    }

    if (isConnected) {
      handleConnected()
    }

    room.on(RoomEvent.Connected, handleConnected)
    room.on(RoomEvent.ParticipantConnected, handleParticipantConnected)
    room.on(RoomEvent.TrackPublished, handleTrackPublished)
    room.on(RoomEvent.TrackSubscribed, handleTrackSubscribed)
    room.on(RoomEvent.TrackUnpublished, handleTrackUnpublished)
    room.on(RoomEvent.ParticipantDisconnected, handleParticipantDisconnected)
    room.on(RoomEvent.LocalTrackPublished, handleLocalTrackPublished)
    room.on(RoomEvent.LocalTrackUnpublished, handleLocalTrackUnpublished)
    room.on(RoomEvent.DataReceived, handleDataReceived)
    room.on(RoomEvent.Reconnected, syncSubscriptions)

    return () => {
      room.off(RoomEvent.Connected, handleConnected)
      room.off(RoomEvent.ParticipantConnected, handleParticipantConnected)
      room.off(RoomEvent.TrackPublished, handleTrackPublished)
      room.off(RoomEvent.TrackSubscribed, handleTrackSubscribed)
      room.off(RoomEvent.TrackUnpublished, handleTrackUnpublished)
      room.off(RoomEvent.ParticipantDisconnected, handleParticipantDisconnected)
      room.off(RoomEvent.LocalTrackPublished, handleLocalTrackPublished)
      room.off(RoomEvent.LocalTrackUnpublished, handleLocalTrackUnpublished)
      room.off(RoomEvent.DataReceived, handleDataReceived)
      room.off(RoomEvent.Reconnected, syncSubscriptions)
    }
  }, [
    room,
    isConnected,
    attachMicGainProcessor,
    broadcastWatchState,
    playCue,
    removeParticipantFromViewers,
    removeStreamerViewers,
    sendViewerSyncRequest,
    showStreamViewerToast,
  ])

  const remoteScreenTracks = useMemo(
    () => allScreenShareTracks.filter((trackRef) => !trackRef.participant.isLocal),
    [allScreenShareTracks],
  )

  const remoteSharerIdentities = useMemo(
    () =>
      new Set(
        remoteScreenTracks.map((trackRef) => trackRef.participant.identity),
      ),
    [remoteScreenTracks],
  )

  const watchedScreenTrack = useMemo(() => {
    if (!watchingIdentity) return null
    return (
      remoteScreenTracks.find(
        (trackRef) =>
          trackRef.participant.identity === watchingIdentity &&
          trackRef.publication.isSubscribed &&
          Boolean(trackRef.publication.track),
      ) ?? null
    )
  }, [remoteScreenTracks, watchingIdentity])

  const watchedPresenterName = useMemo(() => {
    if (!watchingIdentity) return ''
    const match = remoteScreenTracks.find(
      (trackRef) => trackRef.participant.identity === watchingIdentity,
    )
    return (
      match?.participant.name?.trim() ||
      match?.participant.identity ||
      watchingIdentity
    )
  }, [remoteScreenTracks, watchingIdentity])

  const handleToggleWatch = useCallback(
    (identity: string) => {
      const previous = watchingIdentityRef.current
      if (previous === identity) {
        setParticipantScreenSubscription(identity, false)
        watchingIdentityRef.current = null
        setWatchingIdentity(null)
        sendStreamWatchStop(identity)
        broadcastWatchState(null)
        return
      }
      if (previous) {
        setParticipantScreenSubscription(previous, false)
        sendStreamWatchStop(previous)
      }
      watchingIdentityRef.current = identity
      setWatchingIdentity(identity)
      setParticipantScreenSubscription(identity, true)
      sendStreamWatchStart(identity)
      broadcastWatchState(identity)
    },
    [
      broadcastWatchState,
      sendStreamWatchStart,
      sendStreamWatchStop,
      setParticipantScreenSubscription,
    ],
  )

  const handleStopWatching = useCallback(() => {
    const previous = watchingIdentityRef.current
    if (previous) {
      setParticipantScreenSubscription(previous, false)
      sendStreamWatchStop(previous)
    }
    watchingIdentityRef.current = null
    setWatchingIdentity(null)
    broadcastWatchState(null)
  }, [
    broadcastWatchState,
    sendStreamWatchStop,
    setParticipantScreenSubscription,
  ])

  // Odaya bağlandığında kayıtlı mikrofon cihazını uygula
  useEffect(() => {
    if (
      !isConnected ||
      appliedInputRef.current ||
      audioInputDevices.length === 0
    ) {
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
    if (
      !isConnected ||
      appliedOutputRef.current ||
      audioOutputDevices.length === 0
    ) {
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

  const handleStopScreenShare = useCallback(async () => {
    if (isTogglingScreen) return
    setIsTogglingScreen(true)
    setActionError(null)
    setScreenShareWarning(null)
    onClearNotice()
    try {
      await localParticipant.setScreenShareEnabled(false)
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Ekran paylaşımı durdurulamadı.'
      setActionError(message)
    } finally {
      setIsTogglingScreen(false)
    }
  }, [isTogglingScreen, localParticipant, onClearNotice])

  const handleScreenShareClick = useCallback(async () => {
    if (!isConnectedRef.current || isTogglingScreen) return
    setActionError(null)
    setScreenShareWarning(null)
    onClearNotice()

    if (isScreenShareEnabled) {
      await handleStopScreenShare()
      return
    }

    if (window.electronAPI?.getScreenSources) {
      setIsScreenPickerOpen(true)
      return
    }

    const baseCapture = {
      resolution: { width: 1920, height: 1080, frameRate: 60 },
      contentHint: 'motion' as const,
    }
    const publishOptions: TrackPublishOptions = {
      simulcast: false,
      videoCodec: 'h264',
      backupCodec: false,
      degradationPreference: 'maintain-framerate',
      videoEncoding: { maxBitrate: 7_500_000, maxFramerate: 60 },
      screenShareEncoding: { maxBitrate: 7_500_000, maxFramerate: 60 },
    }
    const isCancel = (err: unknown) =>
      err instanceof Error &&
      (err.name === 'NotAllowedError' || err.name === 'AbortError')

    setIsTogglingScreen(true)
    try {
      try {
        await localParticipant.setScreenShareEnabled(
          true,
          { ...baseCapture, audio: ECHO_PROTECTED_SCREEN_AUDIO },
          publishOptions,
        )
        return
      } catch (stage1Err) {
        if (isCancel(stage1Err)) return
        console.warn(
          '[screenShare] Yankı korumalı sistem sesi başlatılamadı, sade ses deneniyor:',
          stage1Err,
        )
      }

      try {
        await localParticipant.setScreenShareEnabled(
          true,
          { ...baseCapture, audio: true },
          publishOptions,
        )
        return
      } catch (stage2Err) {
        if (isCancel(stage2Err)) return
        console.warn(
          '[screenShare] Sade sistem sesi başlatılamadı, sessiz yayın deneniyor:',
          stage2Err,
        )
      }

      await localParticipant.setScreenShareEnabled(
        true,
        { ...baseCapture, audio: false },
        publishOptions,
      )
      setScreenShareWarning(SCREEN_AUDIO_FALLBACK_WARNING)
    } catch (err) {
      if (isCancel(err)) return
      setActionError(
        err instanceof Error && err.message
          ? err.message
          : 'Ekran paylaşımı başlatılamadı.',
      )
    } finally {
      setIsTogglingScreen(false)
    }
  }, [
    handleStopScreenShare,
    isScreenShareEnabled,
    isTogglingScreen,
    localParticipant,
    onClearNotice,
  ])

  const handleConfirmScreenShare = useCallback(
    async ({
      sourceId,
      width,
      height,
      fps,
      maxBitrate,
      contentHint,
      withAudio,
    }: ScreenShareSelection) => {
      setIsScreenPickerOpen(false)
      const api = window.electronAPI
      if (!api?.selectScreenSource || !isConnectedRef.current) return

      const baseCapture = {
        resolution: { width, height, frameRate: fps },
        contentHint,
      }
      const publishOptions: TrackPublishOptions = {
        simulcast: false,
        videoCodec: 'h264',
        backupCodec: false,
        degradationPreference: 'maintain-framerate',
        videoEncoding: { maxBitrate, maxFramerate: fps },
        screenShareEncoding: { maxBitrate, maxFramerate: fps },
      }

      setIsTogglingScreen(true)
      setActionError(null)
      setScreenShareWarning(null)
      onClearNotice()
      try {
        if (!withAudio) {
          const selected = await api.selectScreenSource({
            sourceId,
            withAudio: false,
          })
          if (!selected) {
            setActionError('Seçilen ekran kaynağı hazırlanamadı.')
            return
          }

          await localParticipant.setScreenShareEnabled(
            true,
            { ...baseCapture, audio: false },
            publishOptions,
          )
          return
        }

        // 1. Deneme: Yankı korumalı sistem sesi (restrictOwnAudio + echoCancellation)
        const selectedStage1 = await api.selectScreenSource({
          sourceId,
          withAudio: true,
        })
        if (!selectedStage1) {
          setActionError('Seçilen ekran kaynağı hazırlanamadı.')
          return
        }

        try {
          await localParticipant.setScreenShareEnabled(
            true,
            { ...baseCapture, audio: ECHO_PROTECTED_SCREEN_AUDIO },
            publishOptions,
          )
          return
        } catch (stage1Err) {
          console.warn(
            '[screenShare] 1. deneme (yankı korumalı sistem sesi) başarısız, sade sistem sesi deneniyor:',
            stage1Err,
          )
        }

        // 2. Deneme: Sade sistem sesi (audio: true)
        const selectedStage2 = await api.selectScreenSource({
          sourceId,
          withAudio: true,
        })
        if (!selectedStage2) {
          setActionError('Seçilen ekran kaynağı hazırlanamadı.')
          return
        }

        try {
          await localParticipant.setScreenShareEnabled(
            true,
            { ...baseCapture, audio: true },
            publishOptions,
          )
          return
        } catch (stage2Err) {
          console.warn(
            '[screenShare] 2. deneme (sade sistem sesi) başarısız, sessiz yayın deneniyor:',
            stage2Err,
          )
        }

        // 3. Deneme: Sessiz yayın fallback (audio: false)
        const selectedStage3 = await api.selectScreenSource({
          sourceId,
          withAudio: false,
        })
        if (!selectedStage3) {
          setActionError('Seçilen ekran kaynağı hazırlanamadı.')
          return
        }

        await localParticipant.setScreenShareEnabled(
          true,
          { ...baseCapture, audio: false },
          publishOptions,
        )
        setScreenShareWarning(SCREEN_AUDIO_FALLBACK_WARNING)
      } catch (err) {
        if (
          err instanceof Error &&
          (err.name === 'NotAllowedError' || err.name === 'AbortError')
        ) {
          return
        }
        setActionError(
          err instanceof Error && err.message
            ? err.message
            : 'Ekran paylaşımı başlatılamadı.',
        )
      } finally {
        setIsTogglingScreen(false)
      }
    },
    [localParticipant, onClearNotice],
  )

  const handleToggleChat = useCallback(() => {
    setIsChatOpen((prev) => {
      const next = !prev
      if (next) {
        setUnreadCount(0)
      }
      return next
    })
  }, [])

  const handleUnreadMessages = useCallback((count: number) => {
    setUnreadCount((prev) => prev + count)
  }, [])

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

  // Odadan ayrılırken veya bileşen sökülürken aktif yayın izleme sinyalini, bildirim zamanlayıcılarını, PTT ve global kısayolu temizle
  useEffect(() => {
    const toastTimers = viewerToastTimersRef.current
    const activeViewers = activeStreamViewersRef.current
    return () => {
      const activeTarget = watchingIdentityRef.current
      if (activeTarget) {
        watchingIdentityRef.current = null
        sendStreamWatchStop(activeTarget)
      }
      for (const timerId of toastTimers.values()) {
        window.clearTimeout(timerId)
      }
      toastTimers.clear()
      activeViewers.clear()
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
  }, [clearPttReleaseTimer, sendStreamWatchStop])

  const handleLeaveClick = () => {
    isLeavingRef.current = true
    const activeTarget = watchingIdentityRef.current
    if (activeTarget !== null) {
      watchingIdentityRef.current = null
      sendStreamWatchStop(activeTarget)
      broadcastWatchState(null)
    }
    activeStreamViewersRef.current.clear()
    playCue(playUserLeave)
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

  const participantLabelMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const participant of participants) {
      map.set(
        participant.identity,
        participant.isLocal
          ? 'Sen'
          : participant.name?.trim() || participant.identity,
      )
    }
    return map
  }, [participants])

  const getViewersForStreamer = useCallback(
    (streamerIdentity: string): string[] => {
      const names: string[] = []
      for (const [watcherId, targetId] of Object.entries(viewersByWatcher)) {
        if (targetId !== streamerIdentity) continue
        const label = participantLabelMap.get(watcherId)
        if (label) {
          names.push(label)
        }
      }
      return names.sort((a, b) => {
        if (a === 'Sen') return -1
        if (b === 'Sen') return 1
        return a.localeCompare(b, 'tr-TR')
      })
    },
    [participantLabelMap, viewersByWatcher],
  )

  const localStreamViewers = useMemo(
    () =>
      isScreenShareEnabled
        ? getViewersForStreamer(localParticipant.identity)
        : [],
    [getViewersForStreamer, isScreenShareEnabled, localParticipant.identity],
  )

  const watchedStreamViewers = useMemo(
    () => (watchingIdentity ? getViewersForStreamer(watchingIdentity) : []),
    [getViewersForStreamer, watchingIdentity],
  )

  const connectionLabel =
    connectionState === ConnectionState.Reconnecting ||
    connectionState === ConnectionState.SignalReconnecting
      ? 'Yeniden bağlanıyor...'
      : connectionState === ConnectionState.Connecting
        ? 'Bağlanıyor...'
        : null

  const activeError =
    actionError || notice || lastMicrophoneError?.message || null

  const pttActiveInElectron =
    talkMode === 'ptt' && isElectron && pttStatus.available
  const isMicButtonDisabled =
    isTogglingMic || !isConnected || (pttActiveInElectron && !isDeafened)

  const micButtonLabel = isDeafened
    ? 'Mikrofon Kapalı'
    : talkMode === 'ptt' && isPttActive
      ? 'Konuşuyor (PTT)'
      : isMicrophoneEnabled
        ? 'Mikrofon Açık'
        : 'Mikrofon Kapalı'

  const isWatchingStream = watchingIdentity !== null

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

      {isScreenShareEnabled && (
        <div className="sharing-banner" role="status">
          <div className="sharing-banner-left">
            <span className="live-dot" aria-hidden="true" />
            <span>Ekranını paylaşıyorsun</span>
            <span
              className={`sharing-viewers-badge${localStreamViewers.length === 0 ? ' sharing-viewers-badge--empty' : ''}`}
            >
              <EyeIcon />
              {localStreamViewers.length > 0
                ? `İzleyenler (${localStreamViewers.length}): ${localStreamViewers.join(', ')}`
                : 'Henüz izleyen yok'}
            </span>
          </div>
          <button
            type="button"
            className="btn-banner-stop"
            onClick={() => void handleStopScreenShare()}
            disabled={isTogglingScreen}
          >
            Durdur
          </button>
        </div>
      )}

      {isScreenShareEnabled && screenShareWarning && (
        <div className="screen-warning-banner" role="alert">
          <span>{screenShareWarning}</span>
          <button
            type="button"
            className="btn-warning-close"
            onClick={() => setScreenShareWarning(null)}
            aria-label="Uyarıyı kapat"
            title="Kapat"
          >
            ×
          </button>
        </div>
      )}

      <div className="room-workspace">
        <main
          className={`room-main${isWatchingStream ? ' room-main--watching' : ''}`}
        >
          {activeError && (
            <div className="room-alert" role="alert">
              {activeError}
            </div>
          )}

          {isWatchingStream && (
            <ScreenStage
              presenterName={watchedPresenterName}
              trackRef={watchedScreenTrack}
              audioVolume={screenAudioVolume}
              onAudioVolumeChange={onScreenAudioVolumeChange}
              onStopWatching={handleStopWatching}
              viewers={watchedStreamViewers}
            />
          )}

          {sortedParticipants.length === 0 ? (
            <div className="room-empty">
              <p>Odaya bağlanılıyor...</p>
            </div>
          ) : (
            <section
              className={
                isWatchingStream ? 'participants-strip' : 'participants-grid'
              }
              aria-label="Katılımcılar"
            >
              {sortedParticipants.map((participant) => {
                const volumeKey = getParticipantVolumeKey(participant)
                const userVolume = participantVolumes[volumeKey] ?? 100
                const participantHasScreen = participant.isLocal
                  ? isScreenShareEnabled
                  : remoteSharerIdentities.has(participant.identity)
                const participantViewers = participantHasScreen
                  ? getViewersForStreamer(participant.identity)
                  : []
                return (
                  <ParticipantCard
                    key={participant.identity}
                    participant={participant}
                    isLocal={participant.isLocal}
                    isLocalDeafened={isDeafened}
                    hasScreenShare={participantHasScreen}
                    screenViewers={participantViewers}
                    isWatchingThis={watchingIdentity === participant.identity}
                    compact={isWatchingStream}
                    userVolume={userVolume}
                    micVolume={micVolume}
                    onUserVolumeChange={onUserVolumeChange}
                    onToggleUserLocalMute={onToggleUserLocalMute}
                    onMicVolumeChange={onMicVolumeChange}
                    onToggleWatch={handleToggleWatch}
                  />
                )
              })}
            </section>
          )}
        </main>

        <ChatPanel
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          isDeafened={isDeafened}
          soundEnabled={soundEnabled}
          onUnreadMessages={handleUnreadMessages}
        />
      </div>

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
            className={`btn-control btn-screen${isScreenShareEnabled ? ' btn-screen--active' : ''}`}
            onClick={() => void handleScreenShareClick()}
            disabled={!isConnected || isTogglingScreen}
            aria-pressed={isScreenShareEnabled}
          >
            <ScreenShareIcon />
            <span>
              {isScreenShareEnabled ? 'Paylaşımı Durdur' : 'Ekran Paylaş'}
            </span>
          </button>

          <button
            type="button"
            className={`btn-control btn-chat${isChatOpen ? ' btn-chat--active' : ''}`}
            onClick={handleToggleChat}
            aria-expanded={isChatOpen}
          >
            <ChatIcon />
            <span>Sohbet</span>
            {!isChatOpen && unreadCount > 0 && (
              <span className="unread-badge" aria-label={`${unreadCount} okunmamış mesaj`}>
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`btn-control btn-copy-invite${inviteCopied ? ' btn-copy-invite--copied' : ''}`}
            onClick={() => void handleCopyInvite()}
            title="Oda adını ve şifresini panoya kopyala"
          >
            {inviteCopied ? <CheckIcon /> : <CopyIcon />}
            <span>
              {inviteCopied ? 'Kopyalandı' : 'Oda Bilgilerini Kopyala'}
            </span>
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
        localParticipant={localParticipant}
        isLocalMicMuted={!isMicrophoneEnabled}
        audioInputDevices={audioInputDevices}
        activeAudioInputId={activeAudioInputId}
        onSelectAudioInput={handleSelectAudioInput}
        micVolume={micVolume}
        onMicVolumeChange={onMicVolumeChange}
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
        appVersion={appVersion}
        isCheckingForUpdates={isCheckingForUpdates}
        updateCheckFeedback={updateCheckFeedback}
        onCheckForUpdates={onCheckForUpdates}
      />

      <ScreenPickerModal
        isOpen={isScreenPickerOpen}
        onClose={() => setIsScreenPickerOpen(false)}
        onConfirm={(selection) => void handleConfirmScreenShare(selection)}
      />

      {viewerToasts.length > 0 && (
        <div
          className="stream-viewer-toast-stack"
          aria-live="polite"
          aria-atomic="false"
        >
          {viewerToasts.map((toast) => (
            <div key={toast.id} className="stream-viewer-toast" role="status">
              <EyeIcon />
              <span>{toast.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

interface DownloadedCountdownProps {
  version?: string
  onInstall: () => void
}

function DownloadedCountdown({ version, onInstall }: DownloadedCountdownProps) {
  const [secondsLeft, setSecondsLeft] = useState(3)
  const triggeredRef = useRef(false)

  const triggerInstall = useCallback(() => {
    if (triggeredRef.current) return
    triggeredRef.current = true
    onInstall()
  }, [onInstall])

  useEffect(() => {
    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval)
          triggerInstall()
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => {
      window.clearInterval(interval)
    }
  }, [triggerInstall])

  return (
    <>
      <p className="mandatory-update-text">
        Güncelleme hazır, uygulama yeniden başlatılıyor...
      </p>
      <p className="mandatory-update-subtext">
        {version ? `v${version} · ` : ''}
        {secondsLeft > 0
          ? `${secondsLeft} saniye içinde yeniden başlatılıyor`
          : 'Yeniden başlatılıyor...'}
      </p>
      <button
        type="button"
        className="btn-mandatory-restart"
        onClick={triggerInstall}
      >
        Şimdi Yeniden Başlat
      </button>
    </>
  )
}

interface MandatoryUpdateOverlayProps {
  status: UpdateStatus | null
  onInstall: () => void
}

function MandatoryUpdateOverlay({
  status,
  onInstall,
}: MandatoryUpdateOverlayProps) {
  if (
    !status ||
    (status.status !== 'available' &&
      status.status !== 'downloading' &&
      status.status !== 'downloaded')
  ) {
    return null
  }

  const percent =
    status.status === 'downloading'
      ? Math.min(100, Math.max(0, status.percent))
      : 0

  return (
    <div
      className="mandatory-update-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="mandatory-update-title"
    >
      <div className="mandatory-update-card">
        <img src={appLogo} alt="Sesli Sohbet" className="mandatory-update-logo" />
        <h2 id="mandatory-update-title" className="mandatory-update-title">
          Zorunlu Güncelleme
        </h2>

        {status.status === 'downloaded' ? (
          <DownloadedCountdown version={status.version} onInstall={onInstall} />
        ) : (
          <>
            <p className="mandatory-update-text">
              Zorunlu güncelleme indiriliyor... %{percent}
            </p>
            {status.status === 'available' && status.version && (
              <p className="mandatory-update-subtext">
                Yeni sürüm: v{status.version}
              </p>
            )}
            <div
              className="mandatory-progress-track"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="mandatory-progress-fill"
                style={{ width: `${percent}%` }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  )
}

export default function App() {
  const [username, setUsername] = useState<string>(loadSavedUsername)
  const [room, setRoom] = useState<string>(loadSavedRoom)
  const [password, setPassword] = useState<string>(loadSavedPassword)
  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>(
    loadSavedRecentRooms,
  )
  const [loadingAction, setLoadingAction] = useState<'join' | 'create' | null>(
    null,
  )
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
  const [micVolume, setMicVolume] = useState<number>(loadSavedMicVolume)
  const [participantVolumes, setParticipantVolumes] = useState<
    Record<string, number>
  >(loadSavedParticipantVolumes)
  const [screenAudioVolume, setScreenAudioVolume] = useState<number>(
    loadSavedScreenAudioVolume,
  )

  const previousUserVolumesRef = useRef<Record<string, number>>({})

  const isElectron = Boolean(window.electronAPI?.isElectron)
  const [pttStatus, setPttStatus] = useState<PttStatus>({
    available: false,
    keys: DEFAULT_PTT_KEYS,
  })
  const [appVersion, setAppVersion] = useState<string>('')
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const [updateCheckFeedback, setUpdateCheckFeedback] = useState<string | null>(
    null,
  )

  const wakeTimerRef = useRef<number | null>(null)
  const manualLeaveRef = useRef(false)
  const manualCheckPendingRef = useRef(false)

  const isLoading = loadingAction !== null

  useEffect(() => {
    const api = window.electronAPI
    if (!api) return

    let active = true

    if (api.getPttStatus) {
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
    }

    if (api.getAppVersion) {
      void api
        .getAppVersion()
        .then((version) => {
          if (active && typeof version === 'string' && version.trim()) {
            setAppVersion(version.trim())
          }
        })
        .catch(() => {})
    }

    const unsubscribeUpdate = api.onUpdateStatus
      ? api.onUpdateStatus((status) => {
          if (!active || !status) return
          if (status.status === 'error') {
            console.error('[autoUpdater]', status.message)
          }
          setUpdateStatus(status)
          if (
            status.status === 'available' ||
            status.status === 'downloading' ||
            status.status === 'downloaded'
          ) {
            manualCheckPendingRef.current = false
            setUpdateCheckFeedback(null)
          } else if (
            manualCheckPendingRef.current &&
            status.status === 'not-available'
          ) {
            manualCheckPendingRef.current = false
            setUpdateCheckFeedback('Uygulama güncel.')
          } else if (
            manualCheckPendingRef.current &&
            status.status === 'error'
          ) {
            manualCheckPendingRef.current = false
            setUpdateCheckFeedback('Güncelleme kontrol edilemedi.')
          }
        })
      : undefined

    api.notifyRendererReady?.()

    return () => {
      active = false
      unsubscribeUpdate?.()
    }
  }, [])

  const handleCheckForUpdates = useCallback(() => {
    const api = window.electronAPI
    if (!api?.checkForUpdates) return

    manualCheckPendingRef.current = true
    setUpdateCheckFeedback('Kontrol ediliyor...')

    void api
      .checkForUpdates()
      .then((result) => {
        if (!result) return
        if (result.status === 'dev') {
          manualCheckPendingRef.current = false
          setUpdateCheckFeedback('Geliştirme modunda devre dışı.')
        } else if (
          result.status === 'available' ||
          result.status === 'downloading' ||
          result.status === 'downloaded'
        ) {
          manualCheckPendingRef.current = false
          setUpdateCheckFeedback(null)
          setUpdateStatus(result)
        }
      })
      .catch(() => {
        manualCheckPendingRef.current = false
        setUpdateCheckFeedback('Güncelleme kontrol edilemedi.')
      })
  }, [])

  const handleInstallUpdate = useCallback(() => {
    window.electronAPI?.installUpdate()
  }, [])

  // Giriş ekranında PTT kancası ve global kısayolun kesinlikle kapalı olduğundan emin ol
  useEffect(() => {
    if (session) return
    const api = window.electronAPI
    if (!api) return
    api.configurePtt({ enabled: false, key: pttKey })
    api.setGlobalMuteShortcut({
      enabled: false,
      accelerator: GLOBAL_MUTE_ACCELERATOR,
    })
  }, [session, pttKey])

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

  const handleMicVolumeChange = useCallback((volume: number) => {
    const next = clampNumber(volume, MIC_VOLUME_MIN, MIC_VOLUME_MAX)
    setMicVolume(next)
    writeStorage(STORAGE_KEYS.micVolume, String(next))
  }, [])

  const handleScreenAudioVolumeChange = useCallback((volume: number) => {
    const next = clampNumber(volume, 0, 100)
    setScreenAudioVolume(next)
    writeStorage(STORAGE_KEYS.screenAudioVolume, String(next))
  }, [])

  const handleUserVolumeChange = useCallback(
    (volumeKey: string, volume: number) => {
      const next = clampNumber(volume, 0, 100)
      if (next > 0) {
        previousUserVolumesRef.current[volumeKey] = next
      }
      setParticipantVolumes((prev) => {
        const updated = { ...prev, [volumeKey]: next }
        writeStorage(STORAGE_KEYS.participantVolumes, JSON.stringify(updated))
        return updated
      })
    },
    [],
  )

  const handleToggleUserLocalMute = useCallback((volumeKey: string) => {
    setParticipantVolumes((prev) => {
      const current = prev[volumeKey] ?? 100
      let next: number
      if (current > 0) {
        previousUserVolumesRef.current[volumeKey] = current
        next = 0
      } else {
        const restored = previousUserVolumesRef.current[volumeKey]
        next = restored && restored > 0 ? restored : 100
      }
      const updated = { ...prev, [volumeKey]: next }
      writeStorage(STORAGE_KEYS.participantVolumes, JSON.stringify(updated))
      return updated
    })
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

  const handleSelectRecentRoom = useCallback((entry: RecentRoom) => {
    setRoom(entry.room)
    setPassword(entry.password)
    setError(null)
  }, [])

  const submitRoomAction = async (action: 'join' | 'create') => {
    if (loadingAction !== null) return

    if (!API_URL) {
      setError(
        'Sunucu adresi (VITE_API_URL) tanımlı değil. desktop/.env dosyasını kontrol et.',
      )
      return
    }

    const trimmedUsername = username.trim()
    const trimmedRoom = room.trim()

    setError(null)
    setRoomNotice(null)
    setIsDeafened(false)
    setLoadingAction(action)
    setIsWakingUp(false)

    wakeTimerRef.current = window.setTimeout(() => {
      setIsWakingUp(true)
    }, 3000)

    try {
      let versionHeader = appVersion
      if (!versionHeader && window.electronAPI?.getAppVersion) {
        versionHeader =
          (await window.electronAPI.getAppVersion().catch(() => ''))?.trim() ||
          ''
        if (versionHeader) {
          setAppVersion(versionHeader)
        }
      }

      const endpoint = action === 'create' ? '/rooms/create' : '/rooms/join'
      const response = await fetch(`${API_URL}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-App-Version': versionHeader || 'web',
        },
        body: JSON.stringify({
          username: trimmedUsername,
          room: trimmedRoom,
          password,
        }),
      })

      const data = (await response.json().catch(() => null)) as
        | TokenApiResponse
        | null

      if (!response.ok) {
        setError(extractErrorDetail(data, response.status))
        return
      }

      const serverUrl = data?.url || data?.wsUrl
      if (!data?.token || !serverUrl) {
        setError('Sunucudan geçersiz oturum bilgisi alındı.')
        return
      }

      const resolvedRoom = (data.room || trimmedRoom || DEFAULT_ROOM).trim()
      setUsername(trimmedUsername)
      setRoom(resolvedRoom)
      writeStorage(STORAGE_KEYS.username, trimmedUsername)
      writeStorage(STORAGE_KEYS.room, resolvedRoom)
      writeStorage(STORAGE_KEYS.roomPassword, password)

      setRecentRooms((prev) => {
        const updated = mergeRecentRooms(prev, resolvedRoom, password)
        writeStorage(STORAGE_KEYS.recentRooms, JSON.stringify(updated))
        return updated
      })

      manualLeaveRef.current = false
      setSession({
        token: data.token,
        url: serverUrl,
        room: resolvedRoom,
        password,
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
      setLoadingAction(null)
      setIsWakingUp(false)
    }
  }

  const handleJoinSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void submitRoomAction('join')
  }

  return (
    <div className="app-shell">
      <MandatoryUpdateOverlay
        status={updateStatus}
        onInstall={handleInstallUpdate}
      />
      <div className="app-content">
        {session ? (
          <LiveKitRoom
            className="room-shell"
            token={session.token}
            serverUrl={session.url}
            options={ROOM_OPTIONS}
            connectOptions={CONNECT_OPTIONS}
            connect={true}
            audio={session.initialAudio}
            video={false}
            onDisconnected={handleDisconnected}
            onError={handleRoomError}
            onMediaDeviceFailure={handleMediaDeviceFailure}
          >
            <CustomAudioRenderer
              isDeafened={isDeafened}
              participantVolumes={participantVolumes}
              screenAudioVolume={screenAudioVolume}
            />
            <VoiceRoomView
              roomName={session.room}
              roomPassword={session.password}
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
              micVolume={micVolume}
              onMicVolumeChange={handleMicVolumeChange}
              participantVolumes={participantVolumes}
              onUserVolumeChange={handleUserVolumeChange}
              onToggleUserLocalMute={handleToggleUserLocalMute}
              screenAudioVolume={screenAudioVolume}
              onScreenAudioVolumeChange={handleScreenAudioVolumeChange}
              isElectron={isElectron}
              pttStatus={pttStatus}
              appVersion={appVersion}
              isCheckingForUpdates={updateStatus?.status === 'checking'}
              updateCheckFeedback={updateCheckFeedback}
              onCheckForUpdates={handleCheckForUpdates}
            />
          </LiveKitRoom>
        ) : (
          <div className="login-page">
            <div className="login-card">
              <div className="login-header">
                <img
                  src={appLogo}
                  alt="Sesli Sohbet"
                  className="app-logo"
                />
                <div>
                  <h1 className="login-title">Sesli Sohbet</h1>
                  <p className="login-subtitle">
                    Odaya katıl veya yeni bir oda oluştur
                  </p>
                </div>
              </div>

              <form className="login-form" onSubmit={handleJoinSubmit}>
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

                <div className="form-field">
                  <label htmlFor="password">Şifre</label>
                  <input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Oda şifresi"
                    autoComplete="current-password"
                    disabled={isLoading}
                  />
                </div>

                <div className="login-actions">
                  <button
                    type="submit"
                    className="btn-connect"
                    disabled={isLoading}
                  >
                    {loadingAction === 'join'
                      ? 'Odaya Katılınıyor...'
                      : 'Odaya Katıl'}
                  </button>

                  <button
                    type="button"
                    className="btn-create-room"
                    disabled={isLoading}
                    onClick={() => void submitRoomAction('create')}
                  >
                    {loadingAction === 'create'
                      ? 'Oda Oluşturuluyor...'
                      : 'Oda Oluştur'}
                  </button>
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
              </form>

              {recentRooms.length > 0 && (
                <div className="recent-rooms">
                  <span className="recent-rooms-label">Son Odalar</span>
                  <div className="recent-rooms-list">
                    {recentRooms.map((entry) => {
                      const isSelected =
                        room.trim().toLowerCase() === entry.room.toLowerCase()
                      return (
                        <button
                          key={entry.room.toLowerCase()}
                          type="button"
                          className={`recent-room-chip${isSelected ? ' recent-room-chip--active' : ''}`}
                          onClick={() => handleSelectRecentRoom(entry)}
                          disabled={isLoading}
                          title={`"${entry.room}" odasının bilgilerini doldur`}
                        >
                          {entry.room}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>

            {appVersion && (
              <div className="app-version" aria-label="Uygulama sürümü">
                v{appVersion}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
