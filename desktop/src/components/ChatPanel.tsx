import { Fragment, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useChat, useLocalParticipant } from '@livekit/components-react'
import { playChatPing } from '../utils/sounds'

interface ChatPanelProps {
  isOpen: boolean
  onClose: () => void
  isDeafened: boolean
  soundEnabled: boolean
  onUnreadMessages: (count: number) => void
}

const URL_REGEX = /(https?:\/\/[^\s<>"']+)/g
const TRAILING_PUNCTUATION_REGEX = /[.,!?;:)\]]+$/

function formatTime(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleTimeString('tr-TR', {
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

function renderMessageContent(text: string): ReactNode[] {
  const parts = text.split(URL_REGEX)
  return parts.map((part, index) => {
    if (!part) return null
    if (/^https?:\/\//i.test(part)) {
      const trailingMatch = part.match(TRAILING_PUNCTUATION_REGEX)
      const trailing = trailingMatch ? trailingMatch[0] : ''
      const href = trailing ? part.slice(0, -trailing.length) : part

      return (
        <Fragment key={`link-${index}`}>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="chat-link"
          >
            {href}
          </a>
          {trailing}
        </Fragment>
      )
    }
    return <Fragment key={`text-${index}`}>{part}</Fragment>
  })
}

function CloseIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="18" x2="6" y1="6" y2="18" />
      <line x1="6" x2="18" y1="6" y2="18" />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="22" x2="11" y1="2" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  )
}

export default function ChatPanel({
  isOpen,
  onClose,
  isDeafened,
  soundEnabled,
  onUnreadMessages,
}: ChatPanelProps) {
  const { chatMessages, send, isSending } = useChat()
  const { localParticipant } = useLocalParticipant()

  const [draft, setDraft] = useState('')
  const [sendError, setSendError] = useState<string | null>(null)

  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const seenCountRef = useRef(chatMessages.length)

  const isOpenRef = useRef(isOpen)
  const isDeafenedRef = useRef(isDeafened)
  const soundEnabledRef = useRef(soundEnabled)
  const localIdentityRef = useRef(localParticipant.identity)
  const onUnreadRef = useRef(onUnreadMessages)

  useEffect(() => {
    isOpenRef.current = isOpen
  }, [isOpen])
  useEffect(() => {
    isDeafenedRef.current = isDeafened
  }, [isDeafened])
  useEffect(() => {
    soundEnabledRef.current = soundEnabled
  }, [soundEnabled])
  useEffect(() => {
    localIdentityRef.current = localParticipant.identity
  }, [localParticipant.identity])
  useEffect(() => {
    onUnreadRef.current = onUnreadMessages
  }, [onUnreadMessages])

  // Yeni gelen uzak mesajları izle: panel kapalıysa okunmamış sayacı + ping sesi
  useEffect(() => {
    if (chatMessages.length <= seenCountRef.current) {
      seenCountRef.current = chatMessages.length
      return
    }

    const incoming = chatMessages.slice(seenCountRef.current)
    seenCountRef.current = chatMessages.length

    const remoteIncoming = incoming.filter(
      (msg) => msg.from?.identity !== localIdentityRef.current,
    )

    if (remoteIncoming.length > 0 && !isOpenRef.current) {
      onUnreadRef.current(remoteIncoming.length)
      if (soundEnabledRef.current && !isDeafenedRef.current) {
        playChatPing()
      }
    }
  }, [chatMessages])

  // Mesaj eklendiğinde veya panel açıldığında en alta kaydır
  useEffect(() => {
    if (!isOpen) return
    const container = listRef.current
    if (container) {
      container.scrollTop = container.scrollHeight
    }
  }, [chatMessages, isOpen])

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus()
    }
  }, [isOpen])

  const handleSend = async () => {
    const trimmed = draft.trim()
    if (!trimmed || isSending) return
    setSendError(null)
    setDraft('')
    try {
      await send(trimmed)
    } catch {
      setDraft(trimmed)
      setSendError('Mesaj gönderilemedi. Bağlantını kontrol et.')
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  return (
    <aside
      className={`chat-panel${isOpen ? '' : ' chat-panel--hidden'}`}
      aria-label="Oda Sohbeti"
      aria-hidden={!isOpen}
    >
      <div className="chat-header">
        <h2 className="chat-title">Sohbet</h2>
        <button
          type="button"
          className="btn-icon-close"
          onClick={onClose}
          aria-label="Sohbeti kapat"
        >
          <CloseIcon />
        </button>
      </div>

      <div className="chat-notice">
        Mesajlar sadece oda açıkken geçerlidir.
      </div>

      <div className="chat-messages" ref={listRef}>
        {chatMessages.length === 0 ? (
          <div className="chat-empty">
            Henüz mesaj yok. İlk mesajı gönder!
          </div>
        ) : (
          chatMessages.map((msg) => {
            const isOwn = msg.from?.identity === localParticipant.identity
            const senderName =
              msg.from?.name?.trim() || msg.from?.identity || 'Katılımcı'

            return (
              <div
                key={msg.id || `${msg.timestamp}-${senderName}`}
                className={`chat-message${isOwn ? ' chat-message--own' : ''}`}
              >
                <div className="chat-message-meta">
                  <span className="chat-sender">
                    {senderName}
                    {isOwn ? ' (Sen)' : ''}
                  </span>
                  <span className="chat-time">{formatTime(msg.timestamp)}</span>
                </div>
                <div className="chat-bubble">
                  {renderMessageContent(msg.message)}
                </div>
              </div>
            )
          })
        )}
      </div>

      {sendError && (
        <div className="chat-error" role="alert">
          {sendError}
        </div>
      )}

      <div className="chat-input-bar">
        <textarea
          ref={inputRef}
          className="chat-textarea"
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Mesaj yaz... (Enter gönderir)"
          disabled={isSending}
        />
        <button
          type="button"
          className="btn-chat-send"
          onClick={() => void handleSend()}
          disabled={isSending || !draft.trim()}
          aria-label="Mesaj gönder"
        >
          <SendIcon />
        </button>
      </div>
    </aside>
  )
}
