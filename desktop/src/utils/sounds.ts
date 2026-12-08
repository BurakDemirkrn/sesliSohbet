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
  waveType: OscillatorType = 'sine',
): void {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()

  osc.type = waveType
  osc.frequency.setValueAtTime(startFreq, startTime)
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + durationSec)
  }

  const attack = Math.min(0.008, durationSec * 0.25)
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
    // Yumuşak iki notalı tatlı sohbet tınısı: C6 -> E6 (~155 ms, yumuşak fade-out)
    scheduleTone(ctx, now, 0.075, 1046.5, 1046.5, 0.042, 'triangle')
    scheduleTone(ctx, now + 0.065, 0.09, 1318.5, 1318.5, 0.048, 'sine')
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playUserJoin(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.085, 440, 455, 0.07)
    scheduleTone(ctx, now + 0.085, 0.095, 660, 680, 0.07)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playUserLeave(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.085, 520, 500, 0.07)
    scheduleTone(ctx, now + 0.085, 0.095, 330, 310, 0.07)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playStreamStart(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.07, 523, 530, 0.07)
    scheduleTone(ctx, now + 0.07, 0.07, 659, 668, 0.07)
    scheduleTone(ctx, now + 0.14, 0.08, 784, 795, 0.07)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playStreamStop(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    scheduleTone(ctx, now, 0.075, 659, 645, 0.07)
    scheduleTone(ctx, now + 0.075, 0.085, 440, 425, 0.07)
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}

export function playStreamViewerJoin(): void {
  try {
    const ctx = getAudioContext()
    if (!ctx) return
    const now = ctx.currentTime
    // Sohbet sesinden belirgin şekilde ayrılan, yumuşak yükselen G5 -> B5 -> D6 arpeji (~220 ms)
    scheduleTone(ctx, now, 0.075, 783.99, 783.99, 0.046, 'triangle')
    scheduleTone(ctx, now + 0.065, 0.075, 987.77, 987.77, 0.05, 'sine')
    scheduleTone(ctx, now + 0.13, 0.095, 1174.66, 1174.66, 0.052, 'sine')
  } catch {
    // Ses çalınamazsa sessizce geç
  }
}
