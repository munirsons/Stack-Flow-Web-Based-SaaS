import {
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Menu,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  Save,
  Send,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { readAiCredentials, saveAiCredentials } from '../constants/aiCredentials.js'
import { aiModelOptions, defaultAiModels } from '../constants/aiModels.js'
import ToastMessage from '../components/common/ToastMessage.jsx'
import {
  createConversation,
  deleteConversation,
  editChatMessage,
  listConversations,
  listMessages,
  retryChatMessage,
  sendChatMessage,
  updateConversation,
} from '../api/chat.js'

function getErrorMessage(error, fallback) {
  const detail = error.response?.data?.detail

  if (Array.isArray(detail)) {
    return detail.map((item) => item.msg).join(' ')
  }

  return detail || fallback
}

function formatTime(value) {
  if (!value) {
    return ''
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}

const providerOptions = [
  { id: 'ollama', label: 'Ollama' },
  { id: 'openai', label: 'ChatGPT' },
  { id: 'gemini', label: 'Gemini' },
  { id: 'deepseek', label: 'DeepSeek' },
]

function ChatBoard() {
  const [conversations, setConversations] = useState([])
  const [activeConversationId, setActiveConversationId] = useState('')
  const [messages, setMessages] = useState([])
  const [provider, setProvider] = useState('ollama')
  const [model, setModel] = useState(defaultAiModels.ollama)
  const [apiKeys, setApiKeys] = useState(readAiCredentials)
  const [providerMenuOpen, setProviderMenuOpen] = useState(false)
  const [conversationsOpen, setConversationsOpen] = useState(false)
  const [hoveredProvider, setHoveredProvider] = useState('')
  const [credentialProvider, setCredentialProvider] = useState('')
  const [newTitle, setNewTitle] = useState('My First Chat')
  const [message, setMessage] = useState('')
  const [editingId, setEditingId] = useState('')
  const [editingTitle, setEditingTitle] = useState('')
  const [editingMessageId, setEditingMessageId] = useState('')
  const [editingMessageContent, setEditingMessageContent] = useState('')
  const [copiedMessageId, setCopiedMessageId] = useState('')
  const [responseVersions, setResponseVersions] = useState({})
  const [activeResponseVersions, setActiveResponseVersions] = useState({})
  const [retryingMessageId, setRetryingMessageId] = useState('')
  const [loadingConversations, setLoadingConversations] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [creating, setCreating] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendAnimating, setSendAnimating] = useState(false)
  const [savingTitle, setSavingTitle] = useState(false)
  const [deletingId, setDeletingId] = useState('')
  const [error, setError] = useState('')
  const messageThreadRef = useRef(null)
  const pendingConversationLoadRef = useRef('')

  const activeConversation = useMemo(
    () => conversations.find((item) => item.id === activeConversationId),
    [activeConversationId, conversations],
  )

  const refreshConversations = async () => {
    setLoadingConversations(true)
    setError('')

    try {
      const data = await listConversations()
      setConversations(data)
      setActiveConversationId((currentId) => currentId || data[0]?.id || '')
    } catch (caughtError) {
      setError(getErrorMessage(caughtError, 'Could not load conversations.'))
    } finally {
      setLoadingConversations(false)
    }
  }

  useEffect(() => {
    refreshConversations()
  }, [])

  useEffect(() => {
    if (!activeConversationId) {
      setMessages([])
      return
    }

    if (pendingConversationLoadRef.current === activeConversationId) {
      pendingConversationLoadRef.current = ''
      setLoadingMessages(false)
      return
    }

    let isCurrent = true
    setLoadingMessages(true)
    setError('')

    listMessages(activeConversationId)
      .then((data) => {
        if (isCurrent) {
          setMessages(data)
        }
      })
      .catch((caughtError) => {
        if (isCurrent) {
          setError(getErrorMessage(caughtError, 'Could not load messages.'))
        }
      })
      .finally(() => {
        if (isCurrent) {
          setLoadingMessages(false)
        }
      })

    return () => {
      isCurrent = false
    }
  }, [activeConversationId])

  useEffect(() => {
    const messageThread = messageThreadRef.current
    messageThread?.scrollTo({
      top: messageThread.scrollHeight,
      behavior: 'smooth',
    })
  }, [messages, sending])

  const handleSelectProviderModel = (selectedProvider, selectedModel) => {
    setProvider(selectedProvider)
    setModel(selectedModel)
    setProviderMenuOpen(false)
    setHoveredProvider('')
    setCredentialProvider(selectedProvider === 'ollama' ? '' : selectedProvider)
  }

  const handleCreateConversation = async (event) => {
    event.preventDefault()
    setCreating(true)
    setError('')

    try {
      const conversation = await createConversation({
        title: newTitle.trim() || 'New Chat',
        model: model.trim() || defaultAiModels[provider] || defaultAiModels.ollama,
      })

      setConversations((current) => [conversation, ...current])
      setActiveConversationId(conversation.id)
      setNewTitle('New Chat')
      setConversationsOpen(false)
    } catch (caughtError) {
      setError(getErrorMessage(caughtError, 'Could not create conversation.'))
    } finally {
      setCreating(false)
    }
  }

  const handleRename = async (conversationId) => {
    if (!editingTitle.trim()) {
      return
    }

    setSavingTitle(true)
    setError('')

    try {
      const updated = await updateConversation(conversationId, {
        title: editingTitle.trim(),
      })
      setConversations((current) =>
        current.map((item) => (item.id === conversationId ? updated : item)),
      )
      setEditingId('')
      setEditingTitle('')
    } catch (caughtError) {
      setError(getErrorMessage(caughtError, 'Could not rename conversation.'))
    } finally {
      setSavingTitle(false)
    }
  }

  const handleDelete = async (conversationId) => {
    setDeletingId(conversationId)
    setError('')

    try {
      await deleteConversation(conversationId)
      setConversations((current) => {
        const next = current.filter((item) => item.id !== conversationId)

        if (conversationId === activeConversationId) {
          setActiveConversationId(next[0]?.id || '')
        }

        return next
      })
    } catch (caughtError) {
      setError(getErrorMessage(caughtError, 'Could not delete conversation.'))
    } finally {
      setDeletingId('')
    }
  }

  const handleSend = async (event) => {
    event.preventDefault()

    const outgoingMessage = message.trim()

    if (!outgoingMessage || sending) {
      return
    }

    let conversationId = activeConversationId
    const optimisticMessageId = `pending-${Date.now()}`

    setSendAnimating(true)
    setSending(true)
    setError('')
    setMessage('')

    setMessages((current) => [
      ...current,
      {
        id: optimisticMessageId,
        conversation_id: conversationId || optimisticMessageId,
        role: 'user',
        content: outgoingMessage,
        created_at: new Date().toISOString(),
      },
    ])

    try {
      if (!conversationId) {
        const conversation = await createConversation({
          title: outgoingMessage.slice(0, 80),
          model: model.trim() || defaultAiModels[provider] || defaultAiModels.ollama,
        })
        conversationId = conversation.id
        pendingConversationLoadRef.current = conversation.id
        setConversations((current) => [conversation, ...current])
        setActiveConversationId(conversation.id)
      }

      const response = await sendChatMessage({
        conversation_id: conversationId,
        provider,
        model: model.trim() || null,
        openai_api_key: apiKeys.openai.trim() || null,
        gemini_api_key: apiKeys.gemini.trim() || null,
        deepseek_api_key: apiKeys.deepseek.trim() || null,
        message: outgoingMessage,
      })

      setMessages((current) => [
        ...current.map((item) =>
          item.id === optimisticMessageId ? response.user_message : item,
        ),
        response.assistant_message,
      ])
    } catch (caughtError) {
      setError(getErrorMessage(caughtError, 'AI chat failed. Check backend, Ollama, or API keys.'))
      setMessages((current) => current.filter((item) => item.id !== optimisticMessageId))
      setMessage(outgoingMessage)
    } finally {
      setSending(false)
    }
  }

  const getChatRequest = (conversationId, content, messageId) => ({
    conversation_id: conversationId,
    message_id: messageId,
    provider,
    model: model.trim() || null,
    openai_api_key: apiKeys.openai.trim() || null,
    gemini_api_key: apiKeys.gemini.trim() || null,
    deepseek_api_key: apiKeys.deepseek.trim() || null,
    message: content,
  })

  const handleCopyMessage = async (item) => {
    try {
      await navigator.clipboard.writeText(item.content)
      setCopiedMessageId(item.id)
      window.setTimeout(() => setCopiedMessageId(''), 1600)
    } catch {
      setError('Could not copy this message. Check clipboard permissions.')
    }
  }

  const handleSaveMessageEdit = async (item) => {
    const updatedContent = editingMessageContent.trim()
    if (!updatedContent || sending) return

    const previousMessages = messages
    const itemIndex = previousMessages.findIndex((messageItem) => messageItem.id === item.id)
    if (itemIndex < 0) return

    setMessages([
      ...previousMessages.slice(0, itemIndex),
      { ...item, content: updatedContent },
    ])
    setEditingMessageId('')
    setEditingMessageContent('')
    setSending(true)
    setError('')
    try {
      const response = await editChatMessage(
        getChatRequest(activeConversationId, updatedContent, item.id),
      )
      setMessages([
        ...previousMessages.slice(0, itemIndex),
        response.user_message,
        response.assistant_message,
      ])
    } catch (caughtError) {
      setMessages(previousMessages)
      setError(getErrorMessage(caughtError, 'Could not edit this message.'))
    } finally {
      setSending(false)
    }
  }

  const handleRetryMessage = async (assistantMessage) => {
    if (sending) return
    const assistantIndex = messages.findIndex((item) => item.id === assistantMessage.id)
    const userMessage = messages
      .slice(0, assistantIndex)
      .reverse()
      .find((item) => item.role === 'user')
    if (!userMessage) return

    const previousMessages = messages
    const previousVersions = responseVersions
    const previousActiveVersions = activeResponseVersions
    const existingVersions = responseVersions[userMessage.id] || [assistantMessage]
    const pendingMessage = {
      ...assistantMessage,
      id: `pending-retry-${Date.now()}`,
      content: '',
      created_at: new Date().toISOString(),
    }
    const versionsWithPending = [...existingVersions, pendingMessage]

    setResponseVersions((current) => ({
      ...current,
      [userMessage.id]: versionsWithPending,
    }))
    setActiveResponseVersions((current) => ({
      ...current,
      [userMessage.id]: versionsWithPending.length - 1,
    }))
    setRetryingMessageId(pendingMessage.id)
    setMessages([
      ...previousMessages.slice(0, assistantIndex),
      pendingMessage,
    ])
    setSending(true)
    setError('')
    try {
      const response = await retryChatMessage(
        getChatRequest(activeConversationId, userMessage.content, userMessage.id),
      )
      setMessages([
        ...previousMessages.slice(0, assistantIndex),
        response.assistant_message,
      ])
      setResponseVersions((current) => ({
        ...current,
        [userMessage.id]: [...(current[userMessage.id] || []).slice(0, -1), response.assistant_message],
      }))
    } catch (caughtError) {
      setMessages(previousMessages)
      setResponseVersions(previousVersions)
      setActiveResponseVersions(previousActiveVersions)
      setError(getErrorMessage(caughtError, 'Could not retry this response.'))
    } finally {
      setRetryingMessageId('')
      setSending(false)
    }
  }

  const selectResponseVersion = (userMessageId, versionIndex) => {
    setActiveResponseVersions((current) => ({
      ...current,
      [userMessageId]: versionIndex,
    }))
  }

  return (
    <section className="page-stack chat-page">
      <header className="page-header workspace-page-hero">
        <div>
          <span className="eyebrow">TriFlow</span>
          <h1>AI chat workspace</h1>
          <p>Keep conversations, model choices, and AI responses together in one focused board.</p>
        </div>
      </header>

      <ToastMessage message={error} onClose={() => setError('')} />

      <div className="chat-workspace">
        <aside
          className={`chat-sidebar-panel${conversationsOpen ? ' is-open' : ''}`}
          id="chat-conversations"
        >
          <form className="new-chat-form" onSubmit={handleCreateConversation}>
            <label className="form-label" htmlFor="new-chat-title">
              New conversation
            </label>
            <div className="input-group">
              <input
                className="form-control"
                id="new-chat-title"
                maxLength={120}
                onChange={(event) => setNewTitle(event.target.value)}
                placeholder="My First Chat"
                value={newTitle}
              />
              <button className="btn btn-primary" disabled={creating} type="submit">
                <MessageSquarePlus size={18} />
              </button>
            </div>
          </form>

          <div className="conversation-toolbar">
            <strong>Conversations</strong>
            <div className="conversation-toolbar-actions">
              <span>{conversations.length}</span>
              <button
                aria-label="Refresh conversations"
                className="mini-icon-button"
                onClick={refreshConversations}
                type="button"
              >
                <RefreshCw size={15} />
              </button>
            </div>
          </div>

          <div className="conversation-scroll">
            {loadingConversations ? (
              <div className="empty-state">Loading conversations...</div>
            ) : conversations.length === 0 ? (
              <div className="empty-state">Create a chat to begin.</div>
            ) : (
              conversations.map((conversation) => (
                <article
                  className={`conversation-row ${
                    conversation.id === activeConversationId ? 'active' : ''
                  }`}
                  key={conversation.id}
                >
                  {editingId === conversation.id ? (
                    <div className="rename-row">
                      <input
                        autoFocus
                        className="form-control form-control-sm"
                        maxLength={120}
                        onChange={(event) => setEditingTitle(event.target.value)}
                        value={editingTitle}
                      />
                      <button
                        aria-label="Save title"
                        className="mini-icon-button"
                        disabled={savingTitle}
                        onClick={() => handleRename(conversation.id)}
                        type="button"
                      >
                        <Check size={16} />
                      </button>
                      <button
                        aria-label="Cancel rename"
                        className="mini-icon-button"
                        onClick={() => {
                          setEditingId('')
                          setEditingTitle('')
                        }}
                        type="button"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        className="conversation-select"
                        onClick={() => {
                          setActiveConversationId(conversation.id)
                          setConversationsOpen(false)
                        }}
                        type="button"
                      >
                        <strong>{conversation.title}</strong>
                        <span>{conversation.model}</span>
                      </button>
                      <div className="conversation-actions">
                        <button
                          aria-label="Rename conversation"
                          className="mini-icon-button"
                          onClick={() => {
                            setEditingId(conversation.id)
                            setEditingTitle(conversation.title)
                          }}
                          type="button"
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          aria-label="Delete conversation"
                          className="mini-icon-button danger"
                          disabled={deletingId === conversation.id}
                          onClick={() => handleDelete(conversation.id)}
                          type="button"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </>
                  )}
                </article>
              ))
            )}
          </div>
        </aside>

        {conversationsOpen && (
          <button
            aria-label="Close conversations"
            className="chat-conversations-backdrop"
            onClick={() => setConversationsOpen(false)}
            type="button"
          />
        )}

        <div className="chat-main-panel">
          <div className="chat-controls">
            <div className="chat-active-heading">
              <span className="eyebrow">Active chat</span>
              <div className="chat-active-title">
                <strong>{activeConversation?.title || 'No conversation selected'}</strong>
                <button
                  aria-controls="chat-conversations"
                  aria-expanded={conversationsOpen}
                  aria-label={
                    conversationsOpen ? 'Close conversations' : 'Open conversations'
                  }
                  className="icon-button chat-conversations-toggle"
                  onClick={() => {
                    setConversationsOpen((current) => !current)
                    setProviderMenuOpen(false)
                    setCredentialProvider('')
                  }}
                  type="button"
                >
                  <Menu size={16} />
                </button>
              </div>
            </div>
          </div>

          <div className="message-thread" aria-live="polite" ref={messageThreadRef}>
            {loadingMessages ? (
              <div className="empty-state">Loading messages...</div>
            ) : messages.length === 0 ? (
              <div className="chat-empty">
                <Bot size={42} />
                <h2>Start a conversation with TriFlow AI.</h2>
                <p>
                  Use Ollama locally, or select OpenAI or Gemini when its API key is configured in your backend.
                </p>
              </div>
            ) : (
              messages.map((item, index) => {
                const precedingUserMessage = item.role === 'assistant'
                  ? messages.slice(0, index).reverse().find((messageItem) => messageItem.role === 'user')
                  : null
                const versions = precedingUserMessage
                  ? responseVersions[precedingUserMessage.id]
                  : null
                const versionIndex = precedingUserMessage && versions
                  ? activeResponseVersions[precedingUserMessage.id] ?? versions.length - 1
                  : -1
                const displayedItem = versions?.[versionIndex] || item
                const isRetryPending = displayedItem.id === retryingMessageId

                return (
                <div
                  className={`message-row ${item.role}`}
                  key={item.id}
                >
                  <div className="message-stack">
                    <article className={`message-bubble ${item.role}`}>
                      <div className="message-meta">
                        <strong>{item.role === 'user' ? 'You' : 'Assistant'}</strong>
                        <span>{formatTime(item.created_at)}</span>
                      </div>
                      {editingMessageId === item.id ? (
                        <div className="message-edit-form">
                          <textarea
                            autoFocus
                            className="form-control"
                            onChange={(event) => setEditingMessageContent(event.target.value)}
                            rows={3}
                            value={editingMessageContent}
                          />
                          <button
                            aria-label="Save edited message"
                            className="mini-icon-button"
                            disabled={sending || !editingMessageContent.trim()}
                            onClick={() => handleSaveMessageEdit(item)}
                            title="Save edit and regenerate reply"
                            type="button"
                          >
                            <Save size={15} />
                          </button>
                          <button
                            aria-label="Cancel message edit"
                            className="mini-icon-button"
                            onClick={() => setEditingMessageId('')}
                            title="Cancel edit"
                            type="button"
                          >
                            <X size={15} />
                          </button>
                        </div>
                      ) : (
                        <div className="message-body">
                          {isRetryPending ? (
                            <div className="typing-indicator" aria-label="Generating a new response">
                              <span />
                              <span />
                              <span />
                            </div>
                          ) : (
                            <ReactMarkdown>{displayedItem.content}</ReactMarkdown>
                          )}
                        </div>
                      )}
                    </article>
                    <div className={`message-toolbar ${item.role}`}>
                  {item.role === 'assistant' && versions?.length > 1 && (
                    <div className="response-version-control" aria-label="Response versions">
                      <button
                        aria-label="Show previous response"
                        className="mini-icon-button"
                        disabled={versionIndex <= 0}
                        onClick={() => selectResponseVersion(precedingUserMessage.id, versionIndex - 1)}
                        title="Previous response"
                        type="button"
                      >
                        <ChevronLeft size={15} />
                      </button>
                      <button
                        aria-label="Show next response"
                        className="mini-icon-button"
                        disabled={versionIndex >= versions.length - 1}
                        onClick={() => selectResponseVersion(precedingUserMessage.id, versionIndex + 1)}
                        title="Next response"
                        type="button"
                      >
                        <ChevronRight size={15} />
                      </button>
                    </div>
                  )}
                      <div className="message-actions">
                    {!isRetryPending && (
                      <button
                        aria-label={copiedMessageId === item.id ? 'Copied message' : 'Copy message'}
                        className="mini-icon-button"
                        onClick={() => handleCopyMessage(displayedItem)}
                        title={copiedMessageId === item.id ? 'Copied' : 'Copy'}
                        type="button"
                      >
                        {copiedMessageId === item.id ? <Check size={15} /> : <Copy size={15} />}
                      </button>
                    )}
                    {item.role === 'user' && (
                      <button
                        aria-label="Edit message"
                        className="mini-icon-button"
                        disabled={sending}
                        onClick={() => {
                          setEditingMessageId(item.id)
                          setEditingMessageContent(item.content)
                        }}
                        title="Edit and regenerate"
                        type="button"
                      >
                        <Pencil size={15} />
                      </button>
                    )}
                    {item.role === 'assistant' && (
                      <button
                        aria-label="Retry response"
                        className="mini-icon-button"
                        disabled={sending || isRetryPending}
                        onClick={() => handleRetryMessage(item)}
                        title="Retry response"
                        type="button"
                      >
                        <RefreshCw size={15} />
                      </button>
                    )}
                      </div>
                    </div>
                  </div>
                </div>
                )
              })
            )}

            {sending && !retryingMessageId && (
              <article className="message-bubble assistant">
                <div className="message-meta">
                  <strong>Assistant</strong>
                  <span>thinking</span>
                </div>
                <div className="typing-indicator">
                  <span />
                  <span />
                  <span />
                </div>
              </article>
            )}
          </div>

          <form className="message-composer" onSubmit={handleSend}>
            <div className="chat-input-shell">
              {providerMenuOpen && (
                <div
                  className="chat-provider-menu"
                  onMouseLeave={() => setHoveredProvider('')}
                >
                  <div aria-label="AI providers" className="chat-provider-list" role="menu">
                    {providerOptions.map((option) => (
                      <button
                        aria-expanded={hoveredProvider === option.id}
                        className={`chat-provider-option${provider === option.id ? ' is-active' : ''}`}
                        key={option.id}
                        onClick={() => setHoveredProvider(option.id)}
                        onFocus={() => setHoveredProvider(option.id)}
                        onMouseEnter={() => setHoveredProvider(option.id)}
                        role="menuitem"
                        type="button"
                      >
                        {option.label}
                        <ChevronRight size={15} />
                      </button>
                    ))}
                  </div>
                  {hoveredProvider && (
                    <div
                      aria-label={`${providerOptions.find((option) => option.id === hoveredProvider)?.label} models`}
                      className="chat-model-menu"
                    >
                      <div className="chat-model-list">
                        {(aiModelOptions[hoveredProvider] ?? []).map((option) => (
                          <button
                            className="chat-model-option"
                            key={option.id}
                            onClick={() =>
                              handleSelectProviderModel(hoveredProvider, option.id)
                            }
                            type="button"
                          >
                            {option.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              {credentialProvider && (
                <div
                  className="chat-credentials-popup"
                  role="group"
                >
                  <label htmlFor="chat-provider-api-key">
                    {providerOptions.find((option) => option.id === credentialProvider)?.label}{' '}
                    API key
                  </label>
                  <input
                    autoComplete="off"
                    autoFocus
                    className="form-control"
                    id="chat-provider-api-key"
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        setCredentialProvider('')
                      }
                    }}
                    onChange={(event) => {
                      const nextCredentials = {
                        ...apiKeys,
                        [credentialProvider]: event.target.value,
                      }
                      setApiKeys(nextCredentials)
                      saveAiCredentials(nextCredentials)
                    }}
                    placeholder="Enter API key"
                    type="password"
                    value={apiKeys[credentialProvider] || ''}
                  />
                  <small>
                    Leave blank to use the server key. This key stays in this tab until logout or tab close.
                  </small>
                  <button
                    className="btn btn-primary"
                    onClick={() => setCredentialProvider('')}
                    type="button"
                  >
                    Use {providerOptions.find((option) => option.id === credentialProvider)?.label}
                  </button>
                </div>
              )}
              <textarea
                className="form-control"
                onChange={(event) => setMessage(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault()
                    handleSend(event)
                  }
                }}
                placeholder="Explain FastAPI in simple words."
                rows={2}
                value={message}
              />
              <div className="chat-composer-tools">
                <button
                  aria-expanded={providerMenuOpen}
                  aria-haspopup="menu"
                  className="chat-model-trigger"
                  onClick={() => {
                    const opening = !providerMenuOpen
                    setProviderMenuOpen(opening)
                    setCredentialProvider('')
                    if (opening) {
                      setHoveredProvider(provider)
                    }
                  }}
                  type="button"
                >
                  <span>
                    {providerOptions.find((option) => option.id === provider)?.label} ·{' '}
                    {aiModelOptions[provider]?.find((option) => option.id === model)?.label ||
                      model ||
                      'Choose model'}
                  </span>
                  <ChevronUp size={15} />
                </button>
                <button
                  aria-label="Send message"
                  className="btn btn-primary chat-send-button"
                  disabled={!message.trim() || sending}
                  title="Send message"
                  type="submit"
                >
                  <span
                    className={`chat-send-icon${sendAnimating ? ' is-flying' : ''}`}
                    onAnimationEnd={() => setSendAnimating(false)}
                  >
                    <Send size={18} />
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </section>
  )
}

export default ChatBoard
