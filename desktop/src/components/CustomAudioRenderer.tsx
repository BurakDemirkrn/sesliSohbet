import { AudioTrack, useTracks } from '@livekit/components-react'
import { Track } from 'livekit-client'

interface CustomAudioRendererProps {
  isDeafened: boolean
  participantVolumes: Record<string, number>
  screenAudioVolume: number
}

function clampUnitVolume(percent: number): number {
  if (!Number.isFinite(percent)) return 1
  return Math.min(1, Math.max(0, percent / 100))
}

export default function CustomAudioRenderer({
  isDeafened,
  participantVolumes,
  screenAudioVolume,
}: CustomAudioRendererProps) {
  const audioTracks = useTracks(
    [Track.Source.Microphone, Track.Source.ScreenShareAudio],
    { onlySubscribed: true },
  )

  const remoteTracks = audioTracks.filter(
    (trackRef) => !trackRef.participant.isLocal,
  )

  return (
    <div style={{ display: 'none' }}>
      {remoteTracks.map((trackRef) => {
        const isScreenShareAudio =
          trackRef.source === Track.Source.ScreenShareAudio

        let rawPercent = 100
        if (isScreenShareAudio) {
          rawPercent = screenAudioVolume
        } else {
          const volumeKey = (
            trackRef.participant.name || trackRef.participant.identity
          )
            .trim()
            .toLowerCase()
          rawPercent = participantVolumes[volumeKey] ?? 100
        }

        const volume = isDeafened ? 0 : clampUnitVolume(rawPercent)
        const trackKey = `${trackRef.participant.identity}-${trackRef.publication.trackSid || trackRef.source}`

        return <AudioTrack key={trackKey} trackRef={trackRef} volume={volume} />
      })}
    </div>
  )
}
