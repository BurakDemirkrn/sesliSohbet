import type {
  AudioProcessorOptions,
  Track,
  TrackProcessor,
} from 'livekit-client'

const MIN_GAIN = 0.0
const MAX_GAIN = 2.0
const GAIN_TIME_CONSTANT_SEC = 0.015

function clampGain(value: number): number {
  if (!Number.isFinite(value)) return 1.0
  return Math.min(MAX_GAIN, Math.max(MIN_GAIN, value))
}

export class MicGainProcessor
  implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions>
{
  name = 'mic-gain'
  processedTrack?: MediaStreamTrack

  private gainValue: number
  private audioContext: AudioContext | null = null
  private sourceNode: MediaStreamAudioSourceNode | null = null
  private gainNode: GainNode | null = null
  private destinationNode: MediaStreamAudioDestinationNode | null = null

  constructor(initialGain = 1.0) {
    this.gainValue = clampGain(initialGain)
  }

  private cleanupNodes(): void {
    try {
      this.sourceNode?.disconnect()
    } catch {
      // Düğüm zaten ayrılmış olabilir
    }
    try {
      this.gainNode?.disconnect()
    } catch {
      // Düğüm zaten ayrılmış olabilir
    }

    if (this.processedTrack) {
      try {
        this.processedTrack.stop()
      } catch {
        // Track zaten durmuş olabilir
      }
      this.processedTrack = undefined
    }

    if (this.destinationNode) {
      for (const track of this.destinationNode.stream.getTracks()) {
        try {
          track.stop()
        } catch {
          // Track zaten durmuş olabilir
        }
      }
    }

    this.sourceNode = null
    this.gainNode = null
    this.destinationNode = null
    this.audioContext = null
  }

  private setup(opts: AudioProcessorOptions): void {
    this.cleanupNodes()

    const { audioContext, track } = opts
    if (!audioContext) {
      throw new Error('MicGainProcessor için AudioContext gerekli.')
    }

    this.audioContext = audioContext
    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => {})
    }

    const inputStream = new MediaStream([track])
    const sourceNode = audioContext.createMediaStreamSource(inputStream)
    const gainNode = audioContext.createGain()
    const destinationNode = audioContext.createMediaStreamDestination()

    gainNode.gain.setValueAtTime(this.gainValue, audioContext.currentTime)

    sourceNode.connect(gainNode)
    gainNode.connect(destinationNode)

    this.sourceNode = sourceNode
    this.gainNode = gainNode
    this.destinationNode = destinationNode
    this.processedTrack = destinationNode.stream.getAudioTracks()[0]
  }

  async init(opts: AudioProcessorOptions): Promise<void> {
    this.setup(opts)
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    this.setup(opts)
  }

  setGain(value: number): void {
    this.gainValue = clampGain(value)
    if (this.gainNode && this.audioContext) {
      this.gainNode.gain.setTargetAtTime(
        this.gainValue,
        this.audioContext.currentTime,
        GAIN_TIME_CONSTANT_SEC,
      )
    }
  }

  async destroy(): Promise<void> {
    this.cleanupNodes()
  }
}
