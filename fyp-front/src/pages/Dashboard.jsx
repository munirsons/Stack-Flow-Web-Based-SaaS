import {
  CalendarCheck2,
  FileText,
  GitFork,
  MessageSquareText,
  Video,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'

const stats = [
  {
    label: 'AI Chat',
    value: 'Ready',
    icon: MessageSquareText,
  },
  {
    label: 'RAG Documents',
    value: 'Prepared',
    icon: FileText,
  },
]

function Dashboard() {
  const navigate = useNavigate()

  const startMeeting = () => {
    const roomId = crypto.randomUUID?.() || Math.random().toString(36).slice(2, 12)
    navigate(`/meeting/${roomId}`)
  }

  return (
    <section className="page-stack dashboard-page">
      <section className="dashboard-hero">
        <div>
          <span className="eyebrow">TriFlow</span>
          <h1>Build, chat, upload, and learn with your AI workspace.</h1>
        </div>
      </section>

      <section className="dashboard-metrics">
        {stats.map((item) => {
          const Icon = item.icon

          return (
            <article className="metric-card" key={item.label}>
              <Icon size={24} />
              <div>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
              </div>
            </article>
          )
        })}
      </section>

      <section className="dashboard-grid">
        <article className="feature-card">
          <MessageSquareText size={24} />
          <h2>Chat workflows</h2>
          <p>Conversation history, model choice, and AI responses will live in one focused board.</p>
        </article>

        <article className="feature-card">
          <CalendarCheck2 size={24} />
          <h2>Meeting Summary</h2>
          <p>Turn meeting notes and transcripts into clear summaries, key decisions, and follow-up actions.</p>
          <div className="feature-card-actions">
            <button className="btn btn-primary" onClick={startMeeting} type="button">
              <Video size={17} /> Start meeting
            </button>
            <button className="btn btn-outline-primary" onClick={() => navigate('/meeting-summaries')} type="button">
              View summaries
            </button>
          </div>
        </article>

        <article className="feature-card">
          <GitFork size={24} />
          <h2>Code Space</h2>
          <p>Connect GitHub repositories to explore code, review project context, and keep development work together.</p>
        </article>
      </section>
    </section>
  )
}

export default Dashboard
