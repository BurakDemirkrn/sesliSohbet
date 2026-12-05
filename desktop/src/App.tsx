import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useConnectionState,
  useIsMuted,
  useIsSpeaking,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
} from '@livekit/components-react'
import { ConnectionState, Track } from 'livekit-client'
import type { Participant } from 'livekit-client'
import './App.css'

const API_URL = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
const USERNAME_STORAGE_KEY = 'ekip-ses:username'
const DEFAULT_ROOM = 'ana-oda'

interface SessionInfo {
  token: string
  url: string
  room: string
  identity: string
}

interface TokenApiResponse {
  token?: string
  url?: string
  room?: string
  identity?: string
  detail?: string
}

function loadSavedUsername(): string {
  try {
    return localStorage.getItem(USERNAME_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function saveUsername(value: string): void {
  try {
    localStorage.setItem(USERNAME_STORAGE_KEY, value)
  } catch {
    // Depolama erişilemezse sessizce geç
  }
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
}

function ParticipantCard({ participant, isLocal }: ParticipantCardProps) {
  const isSpeaking = useIsSpeaking(participant)
  const isMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
  })

  const displayName = participant.name?.trim() || participant.identity
  const initials = getInitials(displayName)
  const isSpeakingActive = isSpeaking && !isMuted

  return (
    <article
      className={`participant-card${isSpeakingActive ? ' participant-card--speaking' : ''}`}
    >
      <div
        className={`participant-avatar${isSpeakingActive ? ' participant-avatar--speaking' : ''}`}
        aria-hidden="true"
      >
        <span>{initials}</span>
        {isMuted && (
          <span className="avatar-muted-dot" title="Susturuldu">
            <MicOffIcon />
          </span>
        )}
      </div>

      <div className="participant-meta">
        <div className="participant-name-row">
          <span className="participant-name" title={displayName}>
            {displayName}
          </span>
          {isLocal && <span className="participant-self-tag">(Sen)</span>}
        </div>

        <div className="participant-status-row">
          {isMuted ? (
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

interface VoiceRoomViewProps {
  roomName: string
  notice: string | null
  onClearNotice: () => void
  onLeave: () => void
}

function VoiceRoomView({
  roomName,
  notice,
  onClearNotice,
  onLeave,
}: VoiceRoomViewProps) {
  const room = useRoomContext()
  const participants = useParticipants()
  const { localParticipant, isMicrophoneEnabled, lastMicrophoneError } =
    useLocalParticipant()
  const connectionState = useConnectionState()

  const [isTogglingMic, setIsTogglingMic] = useState(false)
  const [micActionError, setMicActionError] = useState<string | null>(null)

  const sortedParticipants = useMemo(() => {
    return [...participants].sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1
      const nameA = a.name?.trim() || a.identity
      const nameB = b.name?.trim() || b.identity
      return nameA.localeCompare(nameB, 'tr-TR')
    })
  }, [participants])

  const handleToggleMicrophone = async () => {
    if (isTogglingMic) return
    setIsTogglingMic(true)
    setMicActionError(null)
    onClearNotice()
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Mikrofon durumu değiştirilemedi.'
      setMicActionError(message)
    } finally {
      setIsTogglingMic(false)
    }
  }

  const handleLeaveClick = () => {
    void room.disconnect()
    onLeave()
  }

  const isConnected = connectionState === ConnectionState.Connected
  const connectionLabel =
    connectionState === ConnectionState.Reconnecting ||
    connectionState === ConnectionState.SignalReconnecting
      ? 'Yeniden bağlanıyor...'
      : connectionState === ConnectionState.Connecting
        ? 'Bağlanıyor...'
        : null

  const activeError =
    micActionError || notice || lastMicrophoneError?.message || null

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

        <button
          type="button"
          className="btn-leave"
          onClick={handleLeaveClick}
        >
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
              />
            ))}
          </section>
        )}
      </main>

      <footer className="room-controls">
        <button
          type="button"
          className={`btn-mic${isMicrophoneEnabled ? ' btn-mic--on' : ' btn-mic--off'}`}
          onClick={handleToggleMicrophone}
          disabled={isTogglingMic || !isConnected}
          aria-pressed={isMicrophoneEnabled}
        >
          {isMicrophoneEnabled ? <MicOnIcon /> : <MicOffIcon />}
          <span>{isMicrophoneEnabled ? 'Mikrofon Açık' : 'Mikrofon Kapalı'}</span>
        </button>
      </footer>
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

  const wakeTimerRef = useRef<number | null>(null)
  const manualLeaveRef = useRef(false)

  useEffect(() => {
    return () => {
      if (wakeTimerRef.current !== null) {
        window.clearTimeout(wakeTimerRef.current)
      }
    }
  }, [])

  const handleLeave = useCallback(() => {
    manualLeaveRef.current = true
    setRoomNotice(null)
    setSession(null)
  }, [])

  const handleDisconnected = useCallback(() => {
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
      saveUsername(trimmedUsername)
    }

    setError(null)
    setRoomNotice(null)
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
        connect={true}
        audio={true}
        video={false}
        onDisconnected={handleDisconnected}
        onError={handleRoomError}
        onMediaDeviceFailure={handleMediaDeviceFailure}
      >
        <RoomAudioRenderer />
        <VoiceRoomView
          roomName={session.room}
          notice={roomNotice}
          onClearNotice={handleClearNotice}
          onLeave={handleLeave}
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
