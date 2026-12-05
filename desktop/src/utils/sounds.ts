const BEEP_GAIN = 0.06

let audioContext: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return null
  }
  if (!audioContext || audioContext.state === 'closed') {
    audioContext = new AudioContext()
  }
  if (audioContext.state === 'suspended') {
    void audioContext.resume().catch(() => {})
  }
  return audioContext
}

function scheduleTone(
  ctx: AudioContext,
  startTime: number,
  durationSec: number,
  startFreq: number,
  endFreq: number,
  peakGain = BEEP_GAIN,
): void {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()

  osc.type = 'sine'
  osc.frequency.setValueAtTime(startFreq, startTime)
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + durationSec)
  }

  const attack = Math.min(0.006, durationSec * 0.25)
  gain.gain.setValueAtTime(0.0001, startTime)
  gain.gain.linearRampToValueAtTime(peakGain, startTime + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec)

  osc.connect(gain)
  gain.connect(ctx.destination)

  osc.start(startTime)
  osc.stop(startTime + durationSec + 0.005)
}

export function playMicOn(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.055, 520, 740)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playMicOff(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.055, 640, 420)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playDeafenOn(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.045, 440, 400)
    scheduleTone(ctx, now + 0.065, 0.05, 340, 290)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playDeafenOff(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.045, 500, 560)
    scheduleTone(ctx, now + 0.065, 0.05, 660, 780)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playChatPing(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.045, 880, 1046, 0.045)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}
