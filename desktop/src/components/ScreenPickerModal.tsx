import { useEffect, useMemo, useState } from 'react'
import type { ScreenSource } from '../types/electron'

export type ScreenShareContentHint = 'detail' | 'motion'

export interface ScreenShareSelection {
  sourceId: string
  width: number
  height: number
  fps: number
  maxBitrate: number
  contentHint: ScreenShareContentHint
  withAudio: boolean
}

type QualityPresetId = '1080p30' | '1080p15' | '720p30'

interface QualityPreset {
  id: QualityPresetId
  title: string
  detail: string
  width: number
  height: number
  fps: number
  maxBitrate: number
  contentHint: ScreenShareContentHint
}

const QUALITY_PRESETS: QualityPreset[] = [
  {
    id: '1080p30',
    title: '1080p 30 FPS (Net / Oyun)',
    detail: '1920×1080 · 30 FPS · maks. 4 Mbps',
    width: 1920,
    height: 1080,
    fps: 30,
    maxBitrate: 4_000_000,
    contentHint: 'motion',
  },
  {
    id: '1080p15',
    title: '1080p 15 FPS (Keskin Metin / Masaüstü)',
    detail: '1920×1080 · 15 FPS · maks. 2.5 Mbps',
    width: 1920,
    height: 1080,
    fps: 15,
    maxBitrate: 2_500_000,
    contentHint: 'detail',
  },
  {
    id: '720p30',
    title: '720p 30 FPS (Düşük Kota)',
    detail: '1280×720 · 30 FPS · maks. 1.8 Mbps',
    width: 1280,
    height: 720,
    fps: 30,
    maxBitrate: 1_800_000,
    contentHint: 'motion',
  },
]

interface ScreenPickerModalProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: (selection: ScreenShareSelection) => void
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

function RefreshIcon() {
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
      <polyline points="23 4 23 10 17 10" />
      <polyline points="1 20 1 14 7 14" />
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
    </svg>
  )
}

export default function ScreenPickerModal({
  isOpen,
  onClose,
  onConfirm,
}: ScreenPickerModalProps) {
  const [sources, setSources] = useState<ScreenSource[]>([])
  const [selectedSourceId, setSelectedSourceId] = useState<string>('')
  const [qualityId, setQualityId] = useState<QualityPresetId>('1080p30')
  const [withAudio, setWithAudio] = useState(true)
  const [isLoading, setIsLoading] = useState(false)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshNonce, setRefreshNonce] = useState(0)

  const hasScreenApi = Boolean(window.electronAPI?.getScreenSources)

  useEffect(() => {
    if (!isOpen) return
    const api = window.electronAPI
    if (!api?.getScreenSources) return

    let cancelled = false
    void api
      .getScreenSources()
      .then((list) => {
        if (cancelled) return
        setSources(list)
        setSelectedSourceId((prev) =>
          list.some((item) => item.id === prev) ? prev : (list[0]?.id ?? ''),
        )
        setError(null)
        setHasLoaded(true)
        setIsLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setError('Ekran ve pencere listesi alınamadı. Tekrar deneyin.')
        setHasLoaded(true)
        setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [isOpen, refreshNonce])

  const handleRefresh = () => {
    if (!hasScreenApi || isLoading) return
    setIsLoading(true)
    setError(null)
    setRefreshNonce((prev) => prev + 1)
  }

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

  const displayError = !hasScreenApi
    ? 'Ekran kaynakları yalnızca masaüstü uygulamasında listelenebilir.'
    : error

  const screens = useMemo(
    () => sources.filter((source) => source.isScreen),
    [sources],
  )
  const windows = useMemo(
    () => sources.filter((source) => !source.isScreen),
    [sources],
  )

  const activePreset =
    QUALITY_PRESETS.find((preset) => preset.id === qualityId) ??
    QUALITY_PRESETS[0]

  const confirmWithSource = (sourceId: string) => {
    if (!sourceId) return
    onConfirm({
      sourceId,
      width: activePreset.width,
      height: activePreset.height,
      fps: activePreset.fps,
      maxBitrate: activePreset.maxBitrate,
      contentHint: activePreset.contentHint,
      withAudio,
    })
  }

  if (!isOpen) return null

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="screen-picker-title"
    >
      <div
        className="picker-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="settings-header">
          <div>
            <h2 id="screen-picker-title" className="settings-title">
              Ekran veya Pencere Seç
            </h2>
            <p className="settings-subtitle">
              Paylaşmak istediğin kaynağı ve yayın kalitesini belirle
            </p>
          </div>
          <button
            type="button"
            className="btn-icon-close"
            onClick={onClose}
            aria-label="Ekran seçiciyi kapat"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="picker-body">
          {displayError && (
            <div className="form-error" role="alert">
              {displayError}
            </div>
          )}

          {(isLoading || (hasScreenApi && !hasLoaded)) && sources.length === 0 ? (
            <div className="picker-empty">
              <span className="spinner" aria-hidden="true" />
              <span>Ekranlar ve pencereler yükleniyor...</span>
            </div>
          ) : sources.length === 0 && !displayError ? (
            <div className="picker-empty">
              <span>Paylaşılabilir ekran veya pencere bulunamadı.</span>
            </div>
          ) : (
            <div className="picker-sections">
              {screens.length > 0 && (
                <section className="picker-section">
                  <h3 className="picker-section-title">
                    Ekranlar ({screens.length})
                  </h3>
                  <div className="picker-grid">
                    {screens.map((source) => (
                      <button
                        key={source.id}
                        type="button"
                        className={`source-card${selectedSourceId === source.id ? ' source-card--selected' : ''}`}
                        onClick={() => setSelectedSourceId(source.id)}
                        onDoubleClick={() => confirmWithSource(source.id)}
                      >
                        <div className="source-thumb-wrap">
                          <img
                            src={source.thumbnail}
                            alt={source.name}
                            className="source-thumb"
                          />
                        </div>
                        <span className="source-name" title={source.name}>
                          {source.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {windows.length > 0 && (
                <section className="picker-section">
                  <h3 className="picker-section-title">
                    Pencereler ({windows.length})
                  </h3>
                  <div className="picker-grid">
                    {windows.map((source) => (
                      <button
                        key={source.id}
                        type="button"
                        className={`source-card${selectedSourceId === source.id ? ' source-card--selected' : ''}`}
                        onClick={() => setSelectedSourceId(source.id)}
                        onDoubleClick={() => confirmWithSource(source.id)}
                      >
                        <div className="source-thumb-wrap">
                          <img
                            src={source.thumbnail}
                            alt={source.name}
                            className="source-thumb"
                          />
                        </div>
                        <span className="source-name" title={source.name}>
                          {source.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          <div className="picker-options">
            <div className="picker-option-group">
              <span className="settings-label">Yayın Kalitesi</span>
              <div
                className="quality-grid"
                role="radiogroup"
                aria-label="Yayın Kalitesi"
              >
                {QUALITY_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={qualityId === preset.id}
                    className={`quality-option${qualityId === preset.id ? ' quality-option--active' : ''}`}
                    onClick={() => setQualityId(preset.id)}
                  >
                    <span className="quality-option-title">{preset.title}</span>
                    <span className="quality-option-detail">
                      {preset.detail}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={withAudio}
                onChange={(event) => setWithAudio(event.target.checked)}
              />
              <span>Sistem sesini paylaş (Windows)</span>
            </label>
          </div>
        </div>

        <div className="picker-footer">
          <button
            type="button"
            className="btn-secondary"
            onClick={handleRefresh}
            disabled={isLoading || !hasScreenApi}
          >
            <RefreshIcon />
            <span>{isLoading ? 'Yenileniyor...' : 'Yenile'}</span>
          </button>

          <div className="picker-footer-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              İptal
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!selectedSourceId || isLoading}
              onClick={() => confirmWithSource(selectedSourceId)}
            >
              Paylaşımı Başlat
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
