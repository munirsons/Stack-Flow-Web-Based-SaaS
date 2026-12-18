import api from './axios.js'

function chooseAudioMimeType() {
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return 'audio/webm;codecs=opus'
  if (MediaRecorder.isTypeSupported('audio/mp4')) return 'audio/mp4'
  throw new Error('This browser does not support a compatible audio recording format.')
}

export function createMeetingAudioRecorder({
  recordingId,
  onError,
}) {
  const streams = new Map()
  const activeRecorders = new Map()
  const nextSegmentNumber = new Map()
  const pendingStops = new Set()
  let active = false
  let timeReference = { elapsedSeconds: 0, receivedAt: performance.now() }

  const getCurrentMeetingOffset = () =>
    timeReference.elapsedSeconds + (performance.now() - timeReference.receivedAt) / 1000

  const startParticipantSegment = (peerId) => {
    const participant = streams.get(peerId)
    if (!active || !participant || activeRecorders.has(peerId)) return

    const audioTrack = participant.stream.getAudioTracks().find((track) => track.readyState === 'live')
    if (!audioTrack) return

    try {
      const mimeType = chooseAudioMimeType()
      const recorder = new MediaRecorder(new MediaStream([audioTrack]), { mimeType })
      const segmentNumber = nextSegmentNumber.get(peerId) || 0
      nextSegmentNumber.set(peerId, segmentNumber + 1)

      const segment = {
        recorder,
        segmentNumber,
        startedAtSeconds: Math.max(0, getCurrentMeetingOffset()),
        mimeType: mimeType.split(';')[0],
        chunkIndex: 0,
        uploadChain: Promise.resolve(),
      }

      recorder.addEventListener('dataavailable', (event) => {
        if (!event.data.size) return
        const chunkIndex = segment.chunkIndex++
        segment.uploadChain = segment.uploadChain.then(async () => {
          const form = new FormData()
          form.append('participant_name', participant.displayName)
          form.append('started_at_seconds', String(segment.startedAtSeconds))
          form.append('chunk_index', String(chunkIndex))
          form.append('mime_type', segment.mimeType)
          form.append('file', event.data, `audio.${segment.mimeType === 'audio/mp4' ? 'mp4' : 'webm'}`)
          await api.post(
            `/meetings/recordings/${recordingId}/tracks/${encodeURIComponent(peerId)}/${segment.segmentNumber}/chunks`,
            form,
            { headers: { 'Content-Type': 'multipart/form-data' } },
          )
        }).catch((error) => {
          onError(error instanceof Error ? error.message : 'A meeting audio chunk could not be saved.')
          throw error
        })
      })

      recorder.start(10000)
      activeRecorders.set(peerId, segment)
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not start recording participant audio.')
    }
  }

  const stopParticipantSegment = (peerId) => {
    const segment = activeRecorders.get(peerId)
    if (!segment) return Promise.resolve()
    activeRecorders.delete(peerId)

    const stopped = new Promise((resolve, reject) => {
      const finish = () => segment.uploadChain.then(resolve, reject)
      if (segment.recorder.state === 'inactive') {
        finish()
        return
      }
      segment.recorder.addEventListener('stop', finish, { once: true })
      segment.recorder.stop()
    })
    pendingStops.add(stopped)
    stopped.finally(() => pendingStops.delete(stopped)).catch(() => {})
    return stopped
  }

  const setStreams = (participants) => {
    const presentPeerIds = new Set()
    for (const participant of participants) {
      presentPeerIds.add(participant.peerId)
      streams.set(participant.peerId, {
        displayName: participant.displayName,
        stream: participant.stream,
      })
      startParticipantSegment(participant.peerId)
    }

    for (const peerId of streams.keys()) {
      if (presentPeerIds.has(peerId)) continue
      streams.delete(peerId)
      void stopParticipantSegment(peerId).catch((error) => {
        onError(error instanceof Error ? error.message : 'A participant recording could not be saved.')
      })
    }
  }

  const setRecordingState = async (state) => {
    if (state.receivedAt !== undefined && state.elapsedSeconds !== undefined) {
      timeReference = {
        elapsedSeconds: state.elapsedSeconds,
        receivedAt: state.receivedAt,
      }
    }
    const shouldRecord = state.status === 'recording'
    if (active === shouldRecord) return
    active = shouldRecord

    if (active) {
      for (const peerId of streams.keys()) startParticipantSegment(peerId)
      return
    }

    await Promise.all([...activeRecorders.keys()].map(stopParticipantSegment))
  }

  const finish = async () => {
    active = false
    await Promise.all([...activeRecorders.keys()].map(stopParticipantSegment))
    await Promise.all([...pendingStops])
    await api.post(`/meetings/recordings/${recordingId}/complete`)
  }

  return {
    setStreams,
    setRecordingState,
    finish,
  }
}
