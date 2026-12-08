import { useEffect, useState } from 'react'
import { useIsSpeaking } from '@livekit/components-react'
import { ParticipantEvent, Track } from 'livekit-client'
import type { Participant } from 'livekit-client'

const RMS_SAMPLE_INTERVAL_MS = 45
const SPEAKING_RMS_THRESHOLD = 0.015
const SPEAKING_HOLD_MS = 180
const LIVE_METER_SAMPLE_INTERVAL_MS = 50
const LIVE_METER_FULL_SCALE_RMS = 0.2

let sharedAudioContext: AudioContext | null = null

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return null
  }
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new AudioContext()
  }
  if (sharedAudioContext.state === 'suspended') {
    void sharedAudioContext.resume().catch(() => {})
  }
  return sharedAudioContext
}

function getMicMediaStreamTrack(participant: Participant): MediaStreamTrack | null {
  const publication = participant.getTrackPublication(Track.Source.Microphone)
  const track = publication?.track?.mediaStreamTrack ?? null
  if (!track || track.readyState === 'ended') {
    return null
  }
  return track
}

function computeRms(samples: Float32Array<ArrayBuffer>): number {
  let sumSq = 0
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]
    sumSq += sample * sample
  }
  return Math.sqrt(sumSq / samples.length)
}

/**
 * Web Audio API (AudioContext + AnalyserNode) ile katılımcının mikrofon track'i
 * üzerinde ~45 ms aralıkla anlık RMS ölçümü yapar; konuşma eşiğini geçtiği anda
 * gecikmesiz (<50 ms) aktif olur ve titremeyi önlemek için ~180 ms sonra kapanır.
 * LiveKit ActiveSpeakersChanged (useIsSpeaking) yedek mekanizma olarak korunur.
 */
export function useInstantSpeaking(
  participant: Participant,
  isMuted: boolean,
): boolean {
  const isServerSpeaking = useIsSpeaking(participant)
  const activeKey = `${participant.identity}:${isMuted ? 'm' : 'l'}`
  const [rmsState, setRmsState] = useState<{ key: string; active: boolean }>({
    key: '',
    active: false,
  })

  useEffect(() => {
    if (isMuted) return

    let boundTrack: MediaStreamTrack | null = null
    let sourceNode: MediaStreamAudioSourceNode | null = null
    let analyserNode: AnalyserNode | null = null
    let sampleBuffer: Float32Array<ArrayBuffer> | null = null
    let speakingActive = false
    let lastAboveThresholdAt = 0

    const detachNodes = () => {
      try {
        sourceNode?.disconnect()
      } catch {
        // Düğüm zaten ayrılmış olabilir
      }
      try {
        analyserNode?.disconnect()
      } catch {
        // Düğüm zaten ayrılmış olabilir
      }
      sourceNode = null
      analyserNode = null
      sampleBuffer = null
      boundTrack = null
    }

    const ensureAnalyser = (): boolean => {
      const currentTrack = getMicMediaStreamTrack(participant)
      if (!currentTrack) {
        if (boundTrack) {
          detachNodes()
        }
        return false
      }

      if (currentTrack === boundTrack && analyserNode && sampleBuffer) {
        return true
      }

      detachNodes()
      const ctx = getSharedAudioContext()
      if (!ctx) return false

      try {
        const stream = new MediaStream([currentTrack])
        const source = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.15
        source.connect(analyser)

        boundTrack = currentTrack
        sourceNode = source
        analyserNode = analyser
        sampleBuffer = new Float32Array(
          new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT),
        )
        return true
      } catch {
        detachNodes()
        return false
      }
    }

    const sample = () => {
      if (!ensureAnalyser() || !analyserNode || !sampleBuffer) {
        if (speakingActive) {
          speakingActive = false
          setRmsState({ key: activeKey, active: false })
        }
        return
      }

      if (sharedAudioContext?.state === 'suspended') {
        void sharedAudioContext.resume().catch(() => {})
      }

      analyserNode.getFloatTimeDomainData(sampleBuffer)
      const rms = computeRms(sampleBuffer)
      const now = performance.now()

      if (rms >= SPEAKING_RMS_THRESHOLD) {
        lastAboveThresholdAt = now
        if (!speakingActive) {
          speakingActive = true
          setRmsState({ key: activeKey, active: true })
        }
      } else if (
        speakingActive &&
        now - lastAboveThresholdAt >= SPEAKING_HOLD_MS
      ) {
        speakingActive = false
        setRmsState({ key: activeKey, active: false })
      }
    }

    const intervalId = window.setInterval(sample, RMS_SAMPLE_INTERVAL_MS)

    participant.on(ParticipantEvent.TrackSubscribed, sample)
    participant.on(ParticipantEvent.TrackUnsubscribed, sample)
    participant.on(ParticipantEvent.LocalTrackPublished, sample)
    participant.on(ParticipantEvent.LocalTrackUnpublished, sample)
    participant.on(ParticipantEvent.TrackUnmuted, sample)

    return () => {
      window.clearInterval(intervalId)
      participant.off(ParticipantEvent.TrackSubscribed, sample)
      participant.off(ParticipantEvent.TrackUnsubscribed, sample)
      participant.off(ParticipantEvent.LocalTrackPublished, sample)
      participant.off(ParticipantEvent.LocalTrackUnpublished, sample)
      participant.off(ParticipantEvent.TrackUnmuted, sample)
      detachNodes()
    }
  }, [participant, isMuted, activeKey])

  if (isMuted) return false
  const isRmsSpeaking = rmsState.key === activeKey && rmsState.active
  return isRmsSpeaking || isServerSpeaking
}

/**
 * Ayarlar penceresindeki canlı mikrofon seviye çubuğu için 0-100 arasında
 * anlık ses yüzdesi üretir; yalnızca modal açıkken ve mikrofon aktifken çalışır.
 */
export function useLocalMicLevel(
  participant: Participant,
  enabled: boolean,
  isMuted: boolean,
): number {
  const activeKey = `${participant.identity}:${enabled && !isMuted ? 'on' : 'off'}`
  const [meterState, setMeterState] = useState<{ key: string; level: number }>({
    key: '',
    level: 0,
  })

  useEffect(() => {
    if (!enabled || isMuted) return

    let boundTrack: MediaStreamTrack | null = null
    let sourceNode: MediaStreamAudioSourceNode | null = null
    let analyserNode: AnalyserNode | null = null
    let sampleBuffer: Float32Array<ArrayBuffer> | null = null
    let smoothedLevel = 0
    let lastReportedLevel = -1

    const detachNodes = () => {
      try {
        sourceNode?.disconnect()
      } catch {
        // Düğüm zaten ayrılmış olabilir
      }
      try {
        analyserNode?.disconnect()
      } catch {
        // Düğüm zaten ayrılmış olabilir
      }
      sourceNode = null
      analyserNode = null
      sampleBuffer = null
      boundTrack = null
    }

    const ensureAnalyser = (): boolean => {
      const currentTrack = getMicMediaStreamTrack(participant)
      if (!currentTrack) {
        if (boundTrack) {
          detachNodes()
        }
        return false
      }

      if (currentTrack === boundTrack && analyserNode && sampleBuffer) {
        return true
      }

      detachNodes()
      const ctx = getSharedAudioContext()
      if (!ctx) return false

      try {
        const stream = new MediaStream([currentTrack])
        const source = ctx.createMediaStreamSource(stream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.2
        source.connect(analyser)

        boundTrack = currentTrack
        sourceNode = source
        analyserNode = analyser
        sampleBuffer = new Float32Array(
          new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT),
        )
        return true
      } catch {
        detachNodes()
        return false
      }
    }

    const sample = () => {
      if (!ensureAnalyser() || !analyserNode || !sampleBuffer) {
        smoothedLevel = 0
        if (lastReportedLevel !== 0) {
          lastReportedLevel = 0
          setMeterState({ key: activeKey, level: 0 })
        }
        return
      }

      if (sharedAudioContext?.state === 'suspended') {
        void sharedAudioContext.resume().catch(() => {})
      }

      analyserNode.getFloatTimeDomainData(sampleBuffer)
      const rms = computeRms(sampleBuffer)
      const rawPercent = Math.min(
        100,
        Math.max(0, (rms / LIVE_METER_FULL_SCALE_RMS) * 100),
      )
      smoothedLevel =
        rawPercent >= smoothedLevel
          ? rawPercent * 0.7 + smoothedLevel * 0.3
          : rawPercent * 0.35 + smoothedLevel * 0.65

      const rounded = smoothedLevel < 1 ? 0 : Math.min(100, Math.round(smoothedLevel))
      if (rounded !== lastReportedLevel) {
        lastReportedLevel = rounded
        setMeterState({ key: activeKey, level: rounded })
      }
    }

    const intervalId = window.setInterval(sample, LIVE_METER_SAMPLE_INTERVAL_MS)

    return () => {
      window.clearInterval(intervalId)
      detachNodes()
    }
  }, [participant, enabled, isMuted, activeKey])

  if (!enabled || isMuted) return 0
  return meterState.key === activeKey ? meterState.level : 0
}
