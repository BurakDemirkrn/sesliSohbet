import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { VideoTrack } from '@livekit/components-react'
import type { TrackReference } from '@livekit/components-react'

interface ScreenStageProps {
  presenterName: string
  trackRef: TrackReference | null
  audioVolume: number
  onAudioVolumeChange: (volume: number) => void
  onStopWatching: () => void
  viewers?: string[]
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

function ExpandIcon() {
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
      <polyline points="15 3 21 3 21 9" />
      <polyline points="9 21 3 21 3 15" />
      <line x1="21" x2="14" y1="3" y2="10" />
      <line x1="3" x2="10" y1="21" y2="14" />
    </svg>
  )
}

function ShrinkIcon() {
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
      <polyline points="4 14 10 14 10 20" />
      <polyline points="20 10 14 10 14 4" />
      <line x1="14" x2="21" y1="10" y2="3" />
      <line x1="3" x2="10" y1="21" y2="14" />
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

export default function ScreenStage({
  presenterName,
  trackRef,
  audioVolume,
  onAudioVolumeChange,
  onStopWatching,
  viewers = [],
}: ScreenStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const previousVolumeRef = useRef(audioVolume > 0 ? audioVolume : 100)
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false)
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false)

  const isFullscreen = isNativeFullscreen || isFallbackFullscreen

  useEffect(() => {
    const handleFullscreenChange = () => {
      const active = document.fullscreenElement === stageRef.current
      setIsNativeFullscreen(active)
      if (active) {
        setIsFallbackFullscreen(false)
      }
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
    }
  }, [])

  useEffect(() => {
    if (!isFallbackFullscreen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsFallbackFullscreen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isFallbackFullscreen])

  useEffect(() => {
    const element = stageRef.current
    return () => {
      if (element && document.fullscreenElement === element) {
        void document.exitFullscreen().catch(() => {})
      }
    }
  }, [])

  const handleSliderChange = (nextValue: number) => {
    if (nextValue > 0) {
      previousVolumeRef.current = nextValue
    }
    onAudioVolumeChange(nextValue)
  }

  const handleToggleMute = () => {
    if (audioVolume > 0) {
      previousVolumeRef.current = audioVolume
      onAudioVolumeChange(0)
    } else {
      onAudioVolumeChange(previousVolumeRef.current || 100)
    }
  }

  const handleToggleFullscreen = async () => {
    const element = stageRef.current
    if (!element) return

    if (document.fullscreenElement === element) {
      try {
        await document.exitFullscreen()
      } catch (err) {
        console.warn('[screenStage] Tam ekrandan çıkılamadı:', err)
      }
      setIsFallbackFullscreen(false)
      return
    }

    if (isFallbackFullscreen) {
      setIsFallbackFullscreen(false)
      return
    }

    try {
      await element.requestFullscreen()
    } catch (err) {
      console.warn(
        '[screenStage] Native tam ekran açılamadı, pencere içi tam ekran kullanılıyor:',
        err,
      )
      setIsFallbackFullscreen(true)
    }
  }

  const handleStopClick = () => {
    if (document.fullscreenElement === stageRef.current) {
      void document.exitFullscreen().catch(() => {})
    }
    setIsFallbackFullscreen(false)
    onStopWatching()
  }

  const sliderStyle = {
    '--slider-fill': `${audioVolume}%`,
  } as CSSProperties

  return (
    <section
      className={`screen-stage${isFullscreen ? ' screen-stage--fullscreen' : ''}${isFallbackFullscreen ? ' screen-stage--fallback-fullscreen' : ''}`}
      ref={stageRef}
      aria-label={`${presenterName} ekran paylaşımı`}
    >
      <div className="screen-stage-bar">
        <div className="screen-stage-info">
          <span className="live-dot" aria-hidden="true" />
          <span className="screen-stage-title">
            {presenterName} ekran paylaşıyor
          </span>
          <span
            className="stage-viewers-pill"
            title={
              viewers.length > 0
                ? `İzleyenler: ${viewers.join(', ')}`
                : 'Henüz izleyen yok'
            }
          >
            <EyeIcon />
            <span>{viewers.length}</span>
            {viewers.length > 0 && (
              <span className="stage-viewers-names">
                ({viewers.join(', ')})
              </span>
            )}
          </span>
        </div>

        <div className="screen-stage-actions">
          <div className="stage-volume" title="Yayın Sesi">
            <button
              type="button"
              className={`btn-volume-icon${audioVolume === 0 ? ' btn-volume-icon--muted' : ''}`}
              onClick={handleToggleMute}
              aria-label={
                audioVolume === 0 ? 'Yayın sesini aç' : 'Yayın sesini sustur'
              }
            >
              {audioVolume === 0 ? <VolumeMutedIcon /> : <VolumeOnIcon />}
            </button>
            <input
              type="range"
              className="volume-slider volume-slider--stage"
              min={0}
              max={100}
              step={1}
              value={audioVolume}
              style={sliderStyle}
              onChange={(event) =>
                handleSliderChange(Number(event.target.value))
              }
              aria-label="Yayın ses seviyesi"
            />
            <button
              type="button"
              className={`btn-volume-pct${audioVolume === 0 ? ' btn-volume-pct--muted' : ''}`}
              onClick={handleToggleMute}
              title={
                audioVolume === 0 ? 'Yayın sesini aç' : 'Yayın sesini sustur'
              }
            >
              %{audioVolume}
            </button>
          </div>

          <button
            type="button"
            className="btn-stage"
            onClick={() => void handleToggleFullscreen()}
          >
            {isFullscreen ? <ShrinkIcon /> : <ExpandIcon />}
            <span>{isFullscreen ? 'Tam Ekrandan Çık' : 'Tam Ekran'}</span>
          </button>
          <button
            type="button"
            className="btn-stage btn-stage--stop"
            onClick={handleStopClick}
          >
            <CloseIcon />
            <span>İzlemeyi Bırak</span>
          </button>
        </div>
      </div>

      <div
        className="screen-stage-viewport"
        onDoubleClick={() => void handleToggleFullscreen()}
      >
        {trackRef ? (
          <VideoTrack trackRef={trackRef} className="screen-stage-video" />
        ) : (
          <div className="screen-stage-loading">
            <span className="spinner" aria-hidden="true" />
            <span>Yayın yükleniyor...</span>
          </div>
        )}
      </div>
    </section>
  )
}
