import {
  Check,
  Copy,
  Mic,
  MicOff,
  PhoneOff,
  Circle,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import api from '../api/axios.js'
import { createMeetingAudioRecorder } from '../api/meetingRecording.js'
import { connectToMeetingSfu } from '../api/meetingSfu.js'

function getDisplayName() {
  try {
    const user = JSON.parse(localStorage.getItem('devnexus_user') || 'null')
    return typeof user?.name === 'string' ? user.name : ''
  } catch {
    return ''
  }
}

function MeetingRoom() {
  const { roomId } = useParams()
  const navigate = useNavigate()
  const [localStream, setLocalStream] = useState(null)
  const [participants, setParticipants] = useState([])
  const [remoteStreams, setRemoteStreams] = useState({})
  const [isMuted, setIsMuted] = useState(false)
  const [isVideoOff, setIsVideoOff] = useState(false)
  const [remoteAudioMuted, setRemoteAudioMuted] = useState(true)
  const [linkCopied, setLinkCopied] = useState(false)
  const [status, setStatus] = useState('Connecting…')
  const [recordingState, setRecordingState] = useState(null)
  const [recordingReady, setRecordingReady] = useState(false)
  const [recordingBusy, setRecordingBusy] = useState(false)
  const [recordingError, setRecordingError] = useState('')
  const meetingSessionRef = useRef(null)
  const audioRecorderRef = useRef(null)
  const recordingSetupRef = useRef(null)
  const meetingRegistrationRef = useRef(false)
  const latestRecordingStateRef = useRef(null)
  const participantsRef = useRef([])
  const remoteStreamsRef = useRef({})
  const wasHostRef = useRef(false)

  useEffect(() => {
    let active = true
    let localMediaStream = null
    meetingSessionRef.current = null
    audioRecorderRef.current = null
    recordingSetupRef.current = null
    meetingRegistrationRef.current = false
    latestRecordingStateRef.current = null
    participantsRef.current = []
    remoteStreamsRef.current = {}
    wasHostRef.current = false
    setParticipants([])
    setRemoteStreams({})
    setRecordingState(null)
    setRecordingReady(false)
    setRecordingError('')

    const reportRecordingError = (errorMessage) => {
      if (active) setRecordingError(errorMessage)
    }

    const syncRecordingStreams = () => {
      const recorder = audioRecorderRef.current
      const state = latestRecordingStateRef.current
      if (!recorder || !state?.isHost || !localMediaStream || !state.localPeerId) return

      const streams = [{
        peerId: state.localPeerId,
        displayName: getDisplayName() || 'Host',
        stream: localMediaStream,
      }]
      for (const participant of participantsRef.current) {
        if (participant.local) continue
        const stream = remoteStreamsRef.current[participant.peerId]
        if (stream) streams.push({ ...participant, stream })
      }
      recorder.setStreams(streams)
    }

    const startMeeting = async () => {
      try {
        localMediaStream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        })
      } catch {
        localMediaStream = new MediaStream()
        if (active) setStatus('Camera or microphone unavailable. Joining as a viewer…')
      }

      if (!active) {
        localMediaStream.getTracks().forEach((track) => track.stop())
        return
      }

      setLocalStream(localMediaStream)
      const token = localStorage.getItem('devnexus_token')
      if (!token) {
        setStatus('Sign in before joining a meeting.')
        return
      }

      meetingSessionRef.current = connectToMeetingSfu({
        roomId,
        displayName: getDisplayName(),
        token,
        localStream: localMediaStream,
        onStatus: (nextStatus) => {
          if (active) setStatus(nextStatus)
        },
        onParticipants: (nextParticipants) => {
          participantsRef.current = nextParticipants
          if (active) setParticipants(nextParticipants)
          syncRecordingStreams()
        },
        onRemoteStreams: (nextStreams) => {
          remoteStreamsRef.current = nextStreams
          if (active) setRemoteStreams(nextStreams)
          syncRecordingStreams()
        },
        onRecordingState: (nextState) => {
          if (!active) return
          latestRecordingStateRef.current = nextState
          setRecordingState(nextState)

          if (nextState.isHost) {
            wasHostRef.current = true
            if (!recordingSetupRef.current) {
              const form = new FormData()
              form.append('meeting_id', roomId)
              form.append('host_name', getDisplayName() || 'Host')
              recordingSetupRef.current = api
                .post('/meetings/recordings', form, {
                  headers: { 'Content-Type': 'multipart/form-data' },
                })
                .then(({ data }) => {
                  if (!active) {
                    return api.post(`/meetings/recordings/${data.id}/complete`)
                  }
                  audioRecorderRef.current = createMeetingAudioRecorder({
                    recordingId: data.id,
                    onError: reportRecordingError,
                  })
                  setRecordingReady(true)
                  syncRecordingStreams()
                  return audioRecorderRef.current.setRecordingState(latestRecordingStateRef.current)
                })
                .catch((error) => {
                  recordingSetupRef.current = null
                  reportRecordingError(
                    error.response?.data?.detail || 'Could not prepare private meeting recording storage.',
                  )
                })
            } else if (audioRecorderRef.current) {
              syncRecordingStreams()
              audioRecorderRef.current.setRecordingState(nextState).catch((error) => {
                reportRecordingError(error instanceof Error ? error.message : 'Recording could not be updated.')
              })
            }
          } else if (!meetingRegistrationRef.current) {
            meetingRegistrationRef.current = true
            const form = new FormData()
            form.append('display_name', getDisplayName() || 'Guest')
            const registerParticipant = async (attempt = 0) => {
              try {
                await api.post(`/meetings/${encodeURIComponent(roomId)}/participants`, form, {
                  headers: { 'Content-Type': 'multipart/form-data' },
                })
              } catch (error) {
                if (error.response?.status === 404 && attempt < 8 && active) {
                  await new Promise((resolve) => window.setTimeout(resolve, 500))
                  return registerParticipant(attempt + 1)
                }
                meetingRegistrationRef.current = false
                reportRecordingError(
                  error.response?.data?.detail || 'Could not register your meeting attendance.',
                )
              }
            }
            void registerParticipant()
          } else if (wasHostRef.current) {
            wasHostRef.current = false
            setRecordingReady(false)
            const recorder = audioRecorderRef.current
            audioRecorderRef.current = null
            if (recorder) {
              recorder.finish().catch((error) => {
                reportRecordingError(error.response?.data?.detail || 'The recording could not be finalized.')
              })
            }
          }
        },
        onMeetingEnded: () => {
          if (!active) return
          setStatus('The host ended this meeting.')
          if (!latestRecordingStateRef.current?.isHost) navigate('/meeting-summaries')
        },
      })
    }

    startMeeting().catch(() => {
      if (active) setStatus('Could not access meeting media. Check camera and microphone permissions.')
    })

    return () => {
      active = false
      if (audioRecorderRef.current) {
        audioRecorderRef.current.finish().catch((error) => {
          console.error('Meeting recording could not be finalized.', error)
        })
      }
      if (meetingSessionRef.current) meetingSessionRef.current.close()
      else localMediaStream?.getTracks().forEach((track) => track.stop())
    }
  }, [navigate, roomId])

  const toggleMute = () => {
    const track = localStream?.getAudioTracks()[0]
    if (track) {
      track.enabled = isMuted
      setIsMuted((current) => !current)
    }
  }

  const toggleVideo = () => {
    const track = localStream?.getVideoTracks()[0]
    if (track) {
      track.enabled = isVideoOff
      setIsVideoOff((current) => !current)
    }
  }

  const copyLink = async () => {
    await navigator.clipboard?.writeText(window.location.href)
    setLinkCopied(true)
    window.setTimeout(() => setLinkCopied(false), 1800)
  }

  const changeRecordingConsent = async (consented) => {
    const state = latestRecordingStateRef.current
    if (!meetingSessionRef.current || !state) return
    if (consented && state.isHost && !recordingReady) return

    setRecordingBusy(true)
    setRecordingError('')
    try {
      await meetingSessionRef.current.setRecordingConsent(consented)
    } catch (error) {
      setRecordingError(error instanceof Error ? error.message : 'Could not update recording consent.')
    } finally {
      setRecordingBusy(false)
    }
  }

  const leaveMeeting = async () => {
    const isHost = recordingState?.isHost
    setRecordingBusy(true)
    if (isHost && audioRecorderRef.current) {
      try {
        await audioRecorderRef.current.finish()
        audioRecorderRef.current = null
      } catch (error) {
        setRecordingError(error.response?.data?.detail || 'Audio was not fully saved. Please try again.')
        setRecordingBusy(false)
        return
      }
    }

    if (isHost && meetingSessionRef.current) {
      try {
        await meetingSessionRef.current.endMeeting()
      } catch (error) {
        setRecordingError(error instanceof Error ? error.message : 'Could not end the meeting.')
        setRecordingBusy(false)
        return
      }
    }

    meetingSessionRef.current?.close()
    navigate(isHost ? '/meeting-summaries' : '/dashboard')
    setRecordingBusy(false)
  }

  const remoteParticipants = participants.filter((participant) => !participant.local)
  const localVideoAvailable = localStream?.getVideoTracks().some((track) => track.readyState === 'live')
  const localConsent = recordingState?.participants?.find(
    (participant) => participant.peerId === recordingState.localPeerId,
  )?.consented
  const waitingForConsent = recordingState?.participants
    ?.filter((participant) => !participant.consented)
    .map((participant) => participant.displayName)

  return (
    <section className="meeting-room">
      <header className="meeting-room__header">
        <div>
          <span className="eyebrow">Live meeting</span>
          <h1>{roomId}</h1>
          <p className="meeting-room__status">
            {participants.length > 1
              ? `${participants.length} participants in the room`
              : status}
          </p>
        </div>
        <button className="btn btn-outline-primary" onClick={copyLink} type="button">
          {linkCopied ? <Check size={17} /> : <Copy size={17} />}
          {linkCopied ? 'Copied' : 'Copy link'}
        </button>
      </header>

      {recordingState && (
        <section className={`meeting-recording-banner ${recordingState.status === 'recording' ? 'is-recording' : ''}`}>
          <div>
            <strong>
              {recordingState.status === 'recording'
                ? <><Circle size={12} fill="currentColor" /> Audio recording is on</>
                : 'Audio recording is paused until everyone consents'}
            </strong>
            <p>
              {recordingState.status === 'recording'
                ? 'Separate audio tracks are saved privately to the host account and transcribed on the backend.'
                : `All participants must consent before audio is saved or transcribed. Waiting for: ${waitingForConsent?.join(', ') || 'participants'}.`}
            </p>
          </div>
          <button
            className="btn btn-outline-primary"
            disabled={recordingBusy || (!localConsent && recordingState.isHost && !recordingReady)}
            onClick={() => changeRecordingConsent(!localConsent)}
            type="button"
          >
            {recordingBusy ? 'Updating…' : localConsent ? 'Withdraw consent' : 'Consent to recording'}
          </button>
        </section>
      )}
      {recordingError && <p className="meeting-recording-error" role="alert">{recordingError}</p>}

      <div className="meeting-room__grid">
        <div className="meeting-stage" aria-label="Meeting video tiles">
          <article className="meeting-tile">
            {localVideoAvailable && !isVideoOff ? (
              <video
                autoPlay
                className="meeting-video"
                muted
                playsInline
                ref={(element) => {
                  if (element && localStream && element.srcObject !== localStream) {
                    element.srcObject = localStream
                  }
                }}
              />
            ) : (
              <div className="meeting-tile__placeholder">
                <VideoOff size={28} />
                <span>{localVideoAvailable ? 'Camera off' : 'Camera unavailable'}</span>
              </div>
            )}
            <span className="meeting-tile__label">You</span>
          </article>

          {remoteParticipants.map((participant) => {
            const stream = remoteStreams[participant.peerId]
            const hasVideo = stream?.getVideoTracks().length > 0
            return (
              <article className="meeting-tile" key={participant.peerId}>
                {hasVideo ? (
                  <video
                    autoPlay
                    className="meeting-video"
                    muted={remoteAudioMuted}
                    playsInline
                    ref={(element) => {
                      if (element && element.srcObject !== stream) element.srcObject = stream
                    }}
                  />
                ) : (
                  <div className="meeting-tile__placeholder">
                    <Video size={28} />
                    <span>{stream ? 'Camera off' : 'Connecting media…'}</span>
                  </div>
                )}
                <span className="meeting-tile__label">{participant.displayName}</span>
              </article>
            )
          })}

          {remoteParticipants.length === 0 && (
            <div className="meeting-empty">
              <Video size={36} />
              <p>{status}</p>
            </div>
          )}
        </div>

        <aside className="meeting-participants">
          <h2>Participants ({participants.length})</h2>
          {participants.map((participant) => (
            <p key={participant.peerId}>
              {participant.local ? 'You' : participant.displayName}
            </p>
          ))}
        </aside>
      </div>

      <footer className="meeting-controls">
        <button
          aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
          className={`meeting-control ${isMuted ? 'is-off' : ''}`}
          onClick={toggleMute}
          type="button"
        >
          {isMuted ? <MicOff /> : <Mic />}
        </button>
        <button
          aria-label={isVideoOff ? 'Turn camera on' : 'Turn camera off'}
          className={`meeting-control ${isVideoOff ? 'is-off' : ''}`}
          onClick={toggleVideo}
          type="button"
        >
          {isVideoOff ? <VideoOff /> : <Video />}
        </button>
        <button
          aria-label={remoteAudioMuted ? 'Unmute meeting audio' : 'Mute meeting audio'}
          className={`meeting-control ${remoteAudioMuted ? 'is-off' : ''}`}
          onClick={() => setRemoteAudioMuted((current) => !current)}
          type="button"
        >
          {remoteAudioMuted ? <VolumeX /> : <Volume2 />}
        </button>
        <button className="btn btn-danger" disabled={recordingBusy} onClick={leaveMeeting} type="button">
          <PhoneOff size={17} />
          {recordingBusy
            ? recordingState?.isHost ? 'Saving and ending…' : 'Leaving meeting…'
            : recordingState?.isHost ? 'End meeting for everyone' : 'Leave meeting'}
        </button>
      </footer>
    </section>
  )
}

export default MeetingRoom
