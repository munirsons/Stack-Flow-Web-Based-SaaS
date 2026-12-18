import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Eye, EyeOff, LogIn, MailQuestion } from 'lucide-react'
import LoadingScreen from '../components/common/LoadingScreen.jsx'
import ToastMessage from '../components/common/ToastMessage.jsx'
import { useAuth } from '../context/useAuth.js'
import { requestPasswordReset } from '../api/profile.js'

function getErrorMessage(error) {
  const detail = error.response?.data?.detail
  const hint = error.response?.data?.hint

  if (Array.isArray(detail)) {
    return detail.map((item) => item.msg).join(' ')
  }

  if (detail) {
    if (String(detail).includes('DEVNEXUS_DATABASE_URL')) {
      return 'Backend database is not configured. Add DEVNEXUS_DATABASE_URL to the backend .env file and restart FastAPI.'
    }

    return hint ? `${detail} ${hint}` : detail
  }

  if (error.code === 'ERR_NETWORK') {
    return 'Cannot reach the backend. Make sure FastAPI is running on localhost:8000.'
  }

  return 'Login failed. Please try again.'
}

function Login() {
  const { initializing, isAuthenticated, login } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [form, setForm] = useState({
    email: '',
    password: '',
  })
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [sendingReset, setSendingReset] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  const from = location.state?.from?.pathname || '/dashboard'

  if (initializing) {
    return <LoadingScreen />
  }

  if (isAuthenticated) {
    return <Navigate to="/dashboard" replace />
  }

  const handleChange = (event) => {
    setForm((current) => ({
      ...current,
      [event.target.name]: event.target.value,
    }))
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setStatus('')
    setSubmitting(true)

    try {
      await login(form)
      navigate(from, { replace: true })
    } catch (caughtError) {
      setError(getErrorMessage(caughtError))
    } finally {
      setSubmitting(false)
    }
  }

  const handleForgotPassword = async () => {
    const email = form.email.trim()

    setError('')
    setStatus('')

    if (!email) {
      setError('Enter your email first, then request a password reset.')
      return
    }

    setSendingReset(true)

    try {
      const response = await requestPasswordReset({ email })
      setStatus(response.message)
    } catch (caughtError) {
      setError(getErrorMessage(caughtError))
    } finally {
      setSendingReset(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-panel" aria-labelledby="login-title">
        <span className="eyebrow">Welcome back</span>
        <h1 id="login-title">Login</h1>
        <p>Access your AI chat board, files, RAG tools, and generators.</p>

        <ToastMessage message={error} onClose={() => setError('')} />
        <ToastMessage
          message={status}
          onClose={() => setStatus('')}
          variant="success"
        />

        <form className="auth-form" onSubmit={handleSubmit}>
          <div>
            <label className="form-label" htmlFor="email">
              Email
            </label>
            <input
              autoComplete="email"
              className="form-control"
              id="email"
              name="email"
              onChange={handleChange}
              placeholder="user@example.com"
              required
              type="email"
              value={form.email}
            />
          </div>

          <div>
            <label className="form-label" htmlFor="password">
              Password
            </label>
            <div className="password-field">
              <input
                autoComplete="current-password"
                className="form-control"
                id="password"
                minLength={1}
                name="password"
                onChange={handleChange}
                placeholder="password123"
                required
                type={showPassword ? 'text' : 'password'}
                value={form.password}
              />
              <button
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="password-toggle"
                onClick={() => setShowPassword((current) => !current)}
                type="button"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            className="auth-secondary-action"
            disabled={sendingReset}
            onClick={handleForgotPassword}
            type="button"
          >
            <MailQuestion size={16} />
            {sendingReset ? 'Sending reset request...' : 'Forgot password?'}
          </button>

          <button className="btn btn-primary w-100" disabled={submitting} type="submit">
            <LogIn size={18} />
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <p className="auth-switch">
          New to TriFlow? <Link to="/register">Create an account</Link>
        </p>
      </section>
    </main>
  )
}

export default Login
