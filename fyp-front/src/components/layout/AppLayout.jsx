import {
  Bot,
  ChevronLeft,
  ChevronRight,
  FileQuestion,
  Files,
  Home,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  Video,
  Settings,
  Sun,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/useAuth.js'

const navItems = [
  {
    label: 'Dashboard',
    path: '/dashboard',
    icon: Home,
  },
  {
    label: 'AI Chat',
    path: '/chat',
    icon: MessageSquareText,
  },
  {
    label: 'Files',
    path: '/files',
    icon: Files,
  },
  {
    label: 'Document Q&A',
    path: '/rag',
    icon: FileQuestion,
  },
  {
    label: 'Meeting Summary',
    path: '/meeting-summaries',
    icon: Video,
  },
  {
    label: 'Settings',
    path: '/profile',
    icon: Settings,
  },
]

function AppLayout() {
  const { logout, user } = useAuth()
  const navigate = useNavigate()
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [sidebarExpanded, setSidebarExpanded] = useState(false)
  const [theme, setTheme] = useState(() => localStorage.getItem('devnexus_theme') || 'light')
  const [avatar, setAvatar] = useState(() => localStorage.getItem('devnexus_avatar') || '')

  const handleLogout = () => {
    logout()
    navigate('/login', { replace: true })
  }

  const closeMobileNav = () => {
    setMobileNavOpen(false)
  }

  useEffect(() => {
    const syncAvatar = () => {
      setAvatar(localStorage.getItem('devnexus_avatar') || '')
    }

    window.addEventListener('devnexus-avatar', syncAvatar)
    window.addEventListener('storage', syncAvatar)

    return () => {
      window.removeEventListener('devnexus-avatar', syncAvatar)
      window.removeEventListener('storage', syncAvatar)
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.documentElement.style.colorScheme = theme
    localStorage.setItem('devnexus_theme', theme)
  }, [theme])

  const toggleTheme = () => {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'))
  }

  return (
    <div className={`workspace-layout ${sidebarExpanded ? 'sidebar-expanded' : ''}`}>
      <aside className={`sidebar ${mobileNavOpen ? 'is-open' : ''}`}>
        <button
          aria-label={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          aria-expanded={sidebarExpanded}
          className="sidebar-expand-button"
          onClick={() => setSidebarExpanded((current) => !current)}
          title={sidebarExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          type="button"
        >
          {sidebarExpanded ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>

        <div className="sidebar-brand">
          <div className="brand-mark">
            <Bot size={22} />
          </div>
          <div>
            <strong>TriFlow</strong>
            <span>AI Chat Board</span>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {navItems.map((item) => {
            const Icon = item.icon

            return (
              <NavLink
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                end={item.path === '/dashboard'}
                key={item.path}
                onClick={closeMobileNav}
                to={item.path}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </NavLink>
            )
          })}
        </nav>

        <div className="sidebar-footer">
          <button
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            aria-pressed={theme === 'dark'}
            className="sidebar-theme-toggle"
            onClick={toggleTheme}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            type="button"
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
          </button>
          <button
            className="sidebar-account"
            onClick={() => {
              closeMobileNav()
              navigate('/profile')
            }}
            type="button"
          >
            <div className="user-pill">
              {avatar ? (
                <img alt="" src={avatar} />
              ) : (
                <span>{user?.name?.charAt(0)?.toUpperCase() || 'D'}</span>
              )}
            </div>
            <div className="user-meta">
              <strong>{user?.name || 'TriFlow user'}</strong>
              <span>{user?.email || 'Signed in'}</span>
            </div>
          </button>
          <button className="btn btn-outline-light w-100" onClick={handleLogout} type="button">
            <LogOut size={18} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {mobileNavOpen && (
        <button
          aria-label="Close navigation"
          className="sidebar-backdrop"
          onClick={closeMobileNav}
          type="button"
        />
      )}

      <div className="workspace-main">
        <button
          aria-label={mobileNavOpen ? 'Close navigation' : 'Open navigation'}
          className="icon-button mobile-menu-button"
          onClick={() => setMobileNavOpen((current) => !current)}
          type="button"
        >
          {mobileNavOpen ? <X size={20} /> : <Menu size={20} />}
        </button>

        <main className="workspace-content">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

export default AppLayout
