import { FileText, LoaderCircle, LogIn, Pencil, Save, Trash2, Video, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api from '../api/axios.js'
import ToastMessage from '../components/common/ToastMessage.jsx'

function formatRecordingSize(sizeBytes) {
  const bytes = Number(sizeBytes) || 0
  if (bytes >= 1024 ** 3) return `${(bytes / (1024 ** 3)).toFixed(2)} GB`
  return `${(bytes / (1024 ** 2)).toFixed(1)} MB`
}

function formatTransferTime(sizeBytes, speedMbps) {
  const seconds = Math.ceil((sizeBytes * 8) / (speedMbps * 1_000_000))
  if (seconds < 60) return `about ${seconds} sec`
  if (seconds < 3600) return `about ${Math.ceil(seconds / 60)} min`
  return `about ${(seconds / 3600).toFixed(1)} hr`
}

function getBrowserDownloadSpeedMbps() {
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection
  const speed = Number(connection?.downlink)
  return Number.isFinite(speed) && speed > 0 ? speed : null
}

function MeetingSummaries() {
  const navigate = useNavigate()
  const [summaries, setSummaries] = useState([])
  const [summaryDrafts, setSummaryDrafts] = useState({})
  const [editingSummaryId, setEditingSummaryId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [roomId, setRoomId] = useState('')
  const [retryingMeetingId, setRetryingMeetingId] = useState(null)
  const [deletingMeetingId, setDeletingMeetingId] = useState(null)

  const startMeeting = () => {
    const newRoomId = crypto.randomUUID?.() || Math.random().toString(36).slice(2, 12)
    navigate(`/meeting/${newRoomId}`)
  }

  const joinMeeting = (event) => {
    event.preventDefault()
    if (roomId.trim()) {
      navigate(`/meeting/${roomId.trim()}`)
    }
  }

  useEffect(() => {
    let active = true
    const loadSummaries = () => api.get('/meetings/summaries')
      .then((response) => {
        if (active) setSummaries(response.data)
      })
      .catch(() => {
        if (active) setError('Meeting summaries could not be loaded. Please try again later.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    void loadSummaries()
    const refresh = window.setInterval(() => {
      void loadSummaries()
    }, 5000)
    return () => {
      active = false
      window.clearInterval(refresh)
    }
  }, [])

  const saveSummary = async (summaryId) => {
    try {
      const { data } = await api.patch(`/meetings/summaries/${summaryId}`, {
        summary: summaryDrafts[summaryId],
      })
      setSummaries((current) => current.map((item) => item.id === summaryId
        ? { ...item, summary: data.summary }
        : item,
      ))
      setEditingSummaryId(null)
      setError('')
    } catch (requestError) {
      setError(requestError.response?.data?.detail || 'Could not save your edited meeting summary.')
    }
  }

  const retrySummary = async (item) => {
    if (!item.recording_id) return
    setRetryingMeetingId(item.meeting_id)
    const path = item.recording_status === 'transcription_failed'
      ? 'retry-transcription'
      : 'retry-summary'
    try {
      await api.post(`/meetings/recordings/${item.recording_id}/${path}`)
      setSummaries((current) => current.map((meeting) => meeting.meeting_id === item.meeting_id
        ? { ...meeting, recording_status: 'processing', processing_error: null }
        : meeting,
      ))
      setError('')
    } catch (requestError) {
      setError(requestError.response?.data?.detail || 'Could not retry meeting summary generation.')
    } finally {
      setRetryingMeetingId(null)
    }
  }

  const deleteSummary = async (item) => {
    const confirmed = window.confirm(
      'Remove this meeting from your dashboard? The shared recording and other attendees’ summaries will remain.',
    )
    if (!confirmed) return

    setDeletingMeetingId(item.meeting_id)
    try {
      await api.delete(`/meetings/summaries/${encodeURIComponent(item.meeting_id)}`)
      setSummaries((current) => current.filter((meeting) => meeting.meeting_id !== item.meeting_id))
      setError('')
    } catch (requestError) {
      setError(requestError.response?.data?.detail || 'Could not delete this meeting summary.')
    } finally {
      setDeletingMeetingId(null)
    }
  }

  return (
    <section className="page-stack">
      <header className="page-header">
        <div>
          <span className="eyebrow">Meetings</span>
          <h1>Meetings</h1>
          <p>Start or join a meeting, then review its saved summaries here.</p>
        </div>
      </header>

      <section className="meeting-hub-actions" aria-label="Meeting actions">
        <article className="meeting-hub-card">
          <Video size={26} />
          <h2>Start a meeting</h2>
          <p>Create a private room and share its link with participants.</p>
          <button className="btn btn-primary" onClick={startMeeting} type="button">
            <Video size={17} /> New meeting
          </button>
        </article>
        <article className="meeting-hub-card">
          <LogIn size={26} />
          <h2>Join a meeting</h2>
          <p>Enter the room ID from a meeting link you received.</p>
          <form className="meeting-join-form" onSubmit={joinMeeting}>
            <label className="visually-hidden" htmlFor="meeting-room-id">Meeting room ID</label>
            <input id="meeting-room-id" onChange={(event) => setRoomId(event.target.value)} placeholder="Enter room ID" required value={roomId} />
            <button className="btn btn-outline-primary" type="submit">Join</button>
          </form>
        </article>
      </section>

      <section className="meeting-summaries-section">
        <div className="meeting-summaries-heading"><FileText size={21} /><h2>Meeting summaries</h2></div>
        {loading && <div className="module-placeholder"><LoaderCircle className="spin" size={28} /><p>Loading summaries…</p></div>}
      {!loading && <ToastMessage message={error} onClose={() => setError('')} />}
      {!loading && summaries.length === 0 && (
        <div className="module-placeholder">
          <Video size={36} />
          <h2>No meeting summaries yet</h2>
          <p>Start a meeting from the dashboard. A summary appears here after the recording is processed.</p>
        </div>
      )}
      {!loading && summaries.length > 0 && (
        <div className="meeting-summary-list">
          {summaries.map((item) => (
            <article className="meeting-summary-card" key={item.meeting_id}>
              <div className="meeting-summary-card__header">
                <div><FileText size={20} /><strong>Meeting: {item.meeting_id}</strong></div>
                <div className="meeting-summary-card__tools">
                  <time>{new Date(item.started_at || item.created_at).toLocaleString()}</time>
                  <button
                    aria-label={`Delete meeting ${item.meeting_id} from your dashboard`}
                    className="btn btn-outline-danger"
                    disabled={deletingMeetingId === item.meeting_id}
                    onClick={() => deleteSummary(item)}
                    type="button"
                  >
                    {deletingMeetingId === item.meeting_id
                      ? <LoaderCircle className="spin" size={16} />
                      : <Trash2 size={16} />}
                    {deletingMeetingId === item.meeting_id ? 'Removing…' : 'Delete'}
                  </button>
                </div>
              </div>
              <p><strong>Host:</strong> {item.host_name}</p>
              {['processing', 'downloading', 'transcribing', 'summarizing', 'transcription_failed', 'summary_failed'].includes(item.recording_status) && (
                <div className="meeting-processing-estimate" role="status">
                  <strong>Recording size: {formatRecordingSize(item.recording_size_bytes)}</strong>
                  {(() => {
                    const bytes = Number(item.recording_size_bytes) || 0
                    const speedMbps = getBrowserDownloadSpeedMbps()
                    if (!bytes) return <p>Audio size is not available yet. Processing time varies by recording and backend load.</p>
                    if (!speedMbps) return <p>Network-speed estimate is unavailable in this browser. Transcription and summary time varies because it runs on the backend.</p>
                    return (
                      <p>
                        Estimated network transfer: {formatTransferTime(bytes, speedMbps)} at about {speedMbps} Mbps.
                        {' '}This is transfer time only; backend transcription and Qwen summary time varies.
                      </p>
                    )
                  })()}
                </div>
              )}
              {item.summary ? editingSummaryId === item.id ? (
                <>
                  <label className="visually-hidden" htmlFor={`meeting-summary-${item.id}`}>Edit meeting summary</label>
                  <textarea
                    id={`meeting-summary-${item.id}`}
                    className="meeting-summary-editor"
                    maxLength={20000}
                    onChange={(event) => setSummaryDrafts((current) => ({
                      ...current,
                      [item.id]: event.target.value,
                    }))}
                    rows={10}
                    value={summaryDrafts[item.id] ?? item.summary}
                  />
                  <div className="meeting-summary-actions">
                    <button className="btn btn-primary" onClick={() => saveSummary(item.id)} type="button">
                      <Save size={16} /> Save my summary
                    </button>
                    <button
                      className="btn btn-outline-primary"
                      onClick={() => {
                        setEditingSummaryId(null)
                        setSummaryDrafts((current) => {
                          const nextDrafts = { ...current }
                          delete nextDrafts[item.id]
                          return nextDrafts
                        })
                      }}
                      type="button"
                    >
                      <X size={16} /> Cancel
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="meeting-summary-text">{item.summary}</div>
                  <button
                    className="btn btn-outline-primary"
                    onClick={() => {
                      setSummaryDrafts((current) => ({ ...current, [item.id]: item.summary }))
                      setEditingSummaryId(item.id)
                    }}
                    type="button"
                  >
                    <Pencil size={16} /> Edit my summary
                  </button>
                </>
              ) : (
                <div className="meeting-summary-pending">
                  <p>
                    {['processing', 'downloading', 'transcribing', 'summarizing'].includes(item.recording_status)
                      ? 'The meeting dialogue is being processed into a Qwen summary.'
                      : item.recording_status === 'transcription_failed' || item.recording_status === 'summary_failed'
                        ? item.processing_error || 'Automatic meeting summary generation failed.'
                        : 'The automatic meeting summary is pending.'}
                  </p>
                  {item.is_host && ['transcription_failed', 'summary_failed'].includes(item.recording_status) && (
                    <button
                      className="btn btn-outline-primary"
                      disabled={retryingMeetingId === item.meeting_id}
                      onClick={() => retrySummary(item)}
                      type="button"
                    >
                      {retryingMeetingId === item.meeting_id
                        ? <LoaderCircle className="spin" size={16} />
                        : null}
                      {retryingMeetingId === item.meeting_id ? 'Starting retry…' : 'Retry summary generation'}
                    </button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      </section>
    </section>
  )
}

export default MeetingSummaries
