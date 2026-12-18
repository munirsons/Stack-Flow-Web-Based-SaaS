import { X } from 'lucide-react'

function ToastMessage({ message, onClose, variant = 'danger' }) {
  if (!message) {
    return null
  }

  const isError = variant === 'danger'

  return (
    <div
      aria-live={isError ? 'assertive' : 'polite'}
      className={`alert alert-${variant} app-toast`}
      role={isError ? 'alert' : 'status'}
    >
      <span>{message}</span>
      <button
        aria-label="Close message"
        className="app-toast-close"
        onClick={onClose}
        type="button"
      >
        <X size={18} />
      </button>
    </div>
  )
}

export default ToastMessage
