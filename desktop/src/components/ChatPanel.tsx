import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ChangeEvent,
  ClipboardEvent,
  DragEvent,
  KeyboardEvent,
  ReactNode,
} from 'react'
import {
  useChat,
  useLocalParticipant,
  useRoomContext,
} from '@livekit/components-react'
import { ConnectionState, RoomEvent } from 'livekit-client'
import type { RemoteParticipant } from 'livekit-client'
import { playChatPing } from '../utils/sounds'

interface ChatPanelProps {
  isOpen: boolean
  onClose: () => void
  isDeafened: boolean
  soundEnabled: boolean
  onUnreadMessages: (count: number) => void
}

interface ChatImageChunkPacket {
  type: 'chat-image-chunk'
  id: string
  index: number
  total: number
  sender: string
  timestamp: number
  mimeType: string
  chunk: string
}

interface ChatImageMessage {
  id: string
  sender: string
  senderIdentity: string
  isOwn: boolean
  timestamp: number
  dataUrl: string
}

interface ImageChunkAssembly {
  id: string
  total: number
  sender: string
  senderIdentity: string
  timestamp: number
  mimeType: string
  chunks: Array<string | undefined>
  receivedCount: number
  createdAt: number
}

interface LightboxImage {
  dataUrl: string
  sender: string
  timestamp: number
}

type TimelineItem =
  | {
      kind: 'text'
      key: string
      timestamp: number
      order: number
      isOwn: boolean
      senderName: string
      text: string
    }
  | {
      kind: 'image'
      key: string
      timestamp: number
      order: number
      isOwn: boolean
      senderName: string
      dataUrl: string
    }

const URL_REGEX = /(https?:\/\/[^\s<>"']+)/g
const TRAILING_PUNCTUATION_REGEX = /[.,!?;:)\]]+$/

const CHAT_IMAGE_TOPIC = 'chat-images'
const IMAGE_MAX_WIDTH = 1280
const IMAGE_COMPRESSION_QUALITY = 0.75
const IMAGE_CHUNK_SIZE = 12_000
const MAX_IMAGE_CHUNKS = 250
const CHUNK_ASSEMBLY_TTL_MS = 60_000

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/webp',
  'image/jpeg',
  'image/png',
  'image/gif',
])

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

function generateImageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `img-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function loadHtmlImage(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Resim dosyası okunamadı.'))
    img.src = objectUrl
  })
}

async function compressImageToBase64(
  file: File,
): Promise<{ mimeType: string; base64: string; dataUrl: string }> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadHtmlImage(objectUrl)
    const naturalWidth = img.naturalWidth || img.width
    const naturalHeight = img.naturalHeight || img.height
    if (!naturalWidth || !naturalHeight) {
      throw new Error('Geçersiz resim boyutları.')
    }

    const scale =
      naturalWidth > IMAGE_MAX_WIDTH ? IMAGE_MAX_WIDTH / naturalWidth : 1
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale))
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale))

    const canvas = document.createElement('canvas')
    canvas.width = targetWidth
    canvas.height = targetHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Resim işlenemedi.')
    }

    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight)

    let dataUrl = canvas.toDataURL('image/webp', IMAGE_COMPRESSION_QUALITY)
    if (!dataUrl.startsWith('data:image/webp;base64,')) {
      dataUrl = canvas.toDataURL('image/jpeg', IMAGE_COMPRESSION_QUALITY)
    }

    const extractPayload = (url: string) => {
      const commaIndex = url.indexOf(',')
      if (commaIndex === -1) return null
      const header = url.slice(0, commaIndex)
      const mimeMatch = header.match(/^data:([^;]+);base64$/i)
      const mimeType = mimeMatch?.[1]?.toLowerCase() ?? ''
      const base64 = url.slice(commaIndex + 1)
      if (!mimeType || !base64) return null
      return { mimeType, base64, dataUrl: url }
    }

    let extracted = extractPayload(dataUrl)
    if (!extracted) {
      throw new Error('Resim sıkıştırılamadı.')
    }

    if (Math.ceil(extracted.base64.length / IMAGE_CHUNK_SIZE) > MAX_IMAGE_CHUNKS) {
      const fallbackUrl = canvas.toDataURL('image/jpeg', 0.6)
      const fallbackExtracted = extractPayload(fallbackUrl)
      if (fallbackExtracted) {
        extracted = fallbackExtracted
      }
    }

    if (Math.ceil(extracted.base64.length / IMAGE_CHUNK_SIZE) > MAX_IMAGE_CHUNKS) {
      throw new Error('Resim boyutu paylaşım için çok büyük.')
    }

    return extracted
  } finally {
    URL.revokeObjectURL(objectUrl)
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

function ImageIcon() {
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
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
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
  const room = useRoomContext()
  const { chatMessages, send, isSending } = useChat()
  const { localParticipant } = useLocalParticipant()

  const [draft, setDraft] = useState('')
  const [sendError, setSendError] = useState<string | null>(null)
  const [imageMessages, setImageMessages] = useState<ChatImageMessage[]>([])
  const [isSendingImage, setIsSendingImage] = useState(false)
  const [isDragActive, setIsDragActive] = useState(false)
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null)

  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const seenCountRef = useRef(chatMessages.length)
  const dragDepthRef = useRef(0)
  const chunkBuffersRef = useRef<Map<string, ImageChunkAssembly>>(new Map())
  const completedImageIdsRef = useRef<Set<string>>(new Set())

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

  // Yeni gelen uzak metin mesajlarını izle: kapalıysa sayaç artır, açık/kapalı fark etmeksizin tatlı bildirim sesi çal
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

    if (remoteIncoming.length > 0) {
      if (!isOpenRef.current) {
        onUnreadRef.current(remoteIncoming.length)
      }
      if (soundEnabledRef.current && !isDeafenedRef.current) {
        playChatPing()
      }
    }
  }, [chatMessages])

  // LiveKit DataChannel üzerinden gelen parçalı sohbet resimlerini topla ve birleştir (yalnızca bellek içi)
  useEffect(() => {
    const buffers = chunkBuffersRef.current
    const completedIds = completedImageIdsRef.current

    const handleDataReceived = (
      payload: Uint8Array,
      participant?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic && topic !== CHAT_IMAGE_TOPIC) return

      let parsed: Partial<ChatImageChunkPacket> | null = null
      try {
        const text = new TextDecoder().decode(payload)
        parsed = JSON.parse(text) as Partial<ChatImageChunkPacket>
      } catch {
        return
      }

      if (!parsed || parsed.type !== 'chat-image-chunk') return

      const { id, index, total, sender, timestamp, mimeType, chunk } = parsed
      if (
        typeof id !== 'string' ||
        !id ||
        typeof index !== 'number' ||
        typeof total !== 'number' ||
        !Number.isInteger(index) ||
        !Number.isInteger(total) ||
        total < 1 ||
        total > MAX_IMAGE_CHUNKS ||
        index < 0 ||
        index >= total ||
        typeof chunk !== 'string' ||
        typeof mimeType !== 'string' ||
        !ALLOWED_IMAGE_MIME_TYPES.has(mimeType.toLowerCase())
      ) {
        return
      }

      const senderIdentity = participant?.identity ?? ''
      if (senderIdentity && senderIdentity === localIdentityRef.current) {
        return
      }
      if (completedIds.has(id)) {
        return
      }

      const now = Date.now()
      for (const [bufferedId, assembly] of buffers.entries()) {
        if (now - assembly.createdAt > CHUNK_ASSEMBLY_TTL_MS) {
          buffers.delete(bufferedId)
        }
      }

      let assembly = buffers.get(id)
      if (!assembly) {
        const resolvedSender =
          (typeof sender === 'string' && sender.trim()) ||
          participant?.name?.trim() ||
          senderIdentity ||
          'Katılımcı'
        const resolvedTimestamp =
          typeof timestamp === 'number' && Number.isFinite(timestamp)
            ? timestamp
            : now

        assembly = {
          id,
          total,
          sender: resolvedSender,
          senderIdentity,
          timestamp: resolvedTimestamp,
          mimeType: mimeType.toLowerCase(),
          chunks: new Array<string | undefined>(total),
          receivedCount: 0,
          createdAt: now,
        }
        buffers.set(id, assembly)
      }

      if (assembly.total !== total) return

      if (assembly.chunks[index] === undefined) {
        assembly.chunks[index] = chunk
        assembly.receivedCount += 1
      }

      if (assembly.receivedCount === assembly.total) {
        const fullBase64 = assembly.chunks.join('')
        buffers.delete(id)
        completedIds.add(id)

        const newImageMessage: ChatImageMessage = {
          id: assembly.id,
          sender: assembly.sender,
          senderIdentity: assembly.senderIdentity,
          isOwn: false,
          timestamp: assembly.timestamp,
          dataUrl: `data:${assembly.mimeType};base64,${fullBase64}`,
        }

        setImageMessages((prev) => [...prev, newImageMessage])

        if (!isOpenRef.current) {
          onUnreadRef.current(1)
        }
        if (soundEnabledRef.current && !isDeafenedRef.current) {
          playChatPing()
        }
      }
    }

    room.on(RoomEvent.DataReceived, handleDataReceived)
    return () => {
      room.off(RoomEvent.DataReceived, handleDataReceived)
      buffers.clear()
      completedIds.clear()
    }
  }, [room])

  const timelineItems = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = []

    chatMessages.forEach((msg, index) => {
      const isOwn = msg.from?.identity === localParticipant.identity
      const senderName =
        msg.from?.name?.trim() || msg.from?.identity || 'Katılımcı'
      items.push({
        kind: 'text',
        key: `text-${msg.id || `${msg.timestamp}-${senderName}-${index}`}`,
        timestamp: msg.timestamp,
        order: index,
        isOwn,
        senderName,
        text: msg.message,
      })
    })

    imageMessages.forEach((img, index) => {
      items.push({
        kind: 'image',
        key: `img-${img.id}`,
        timestamp: img.timestamp,
        order: chatMessages.length + index,
        isOwn: img.isOwn,
        senderName: img.sender,
        dataUrl: img.dataUrl,
      })
    })

    return items.sort((a, b) => {
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp
      return a.order - b.order
    })
  }, [chatMessages, imageMessages, localParticipant.identity])

  // Mesaj veya resim eklendiğinde ya da panel açıldığında en alta kaydır
  useEffect(() => {
    if (!isOpen) return
    const container = listRef.current
    if (container) {
      container.scrollTop = container.scrollHeight
    }
  }, [timelineItems.length, isOpen])

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus()
    }
  }, [isOpen])

  // Lightbox açıkken Escape ile kapat
  useEffect(() => {
    if (!lightboxImage) return
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLightboxImage(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [lightboxImage])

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

  const sendImageFile = useCallback(
    async (file: File) => {
      if (isSendingImage) return
      if (!file.type.startsWith('image/')) {
        setSendError('Yalnızca resim dosyaları paylaşılabilir.')
        return
      }
      if (room.state !== ConnectionState.Connected) {
        setSendError('Odaya bağlı değilken resim gönderilemez.')
        return
      }

      setSendError(null)
      setIsSendingImage(true)

      try {
        const { mimeType, base64, dataUrl } = await compressImageToBase64(file)
        const id = generateImageId()
        const sender =
          localParticipant.name?.trim() ||
          localParticipant.identity ||
          'Katılımcı'
        const timestamp = Date.now()
        const total = Math.max(1, Math.ceil(base64.length / IMAGE_CHUNK_SIZE))
        const encoder = new TextEncoder()

        for (let index = 0; index < total; index += 1) {
          const chunk = base64.slice(
            index * IMAGE_CHUNK_SIZE,
            (index + 1) * IMAGE_CHUNK_SIZE,
          )
          const packet: ChatImageChunkPacket = {
            type: 'chat-image-chunk',
            id,
            index,
            total,
            sender,
            timestamp,
            mimeType,
            chunk,
          }
          const encoded = encoder.encode(JSON.stringify(packet))
          await room.localParticipant.publishData(encoded, {
            reliable: true,
            topic: CHAT_IMAGE_TOPIC,
          })
        }

        completedImageIdsRef.current.add(id)
        setImageMessages((prev) => [
          ...prev,
          {
            id,
            sender,
            senderIdentity: localParticipant.identity,
            isOwn: true,
            timestamp,
            dataUrl,
          },
        ])
      } catch (err) {
        setSendError(
          err instanceof Error && err.message
            ? err.message
            : 'Resim gönderilemedi. Tekrar dene.',
        )
      } finally {
        setIsSendingImage(false)
      }
    },
    [isSendingImage, localParticipant.identity, localParticipant.name, room],
  )

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    void sendImageFile(file)
  }

  const handlePaste = (event: ClipboardEvent<HTMLElement>) => {
    const clipboardData = event.clipboardData
    if (!clipboardData) return

    let imageFile: File | null = null
    for (const item of Array.from(clipboardData.items)) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        imageFile = item.getAsFile()
        if (imageFile) break
      }
    }

    if (!imageFile) {
      for (const file of Array.from(clipboardData.files)) {
        if (file.type.startsWith('image/')) {
          imageFile = file
          break
        }
      }
    }

    if (imageFile) {
      event.preventDefault()
      void sendImageFile(imageFile)
    }
  }

  const hasFilesInDrag = (event: DragEvent<HTMLElement>): boolean => {
    return Array.from(event.dataTransfer.types).includes('Files')
  }

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!hasFilesInDrag(event)) return
    event.preventDefault()
    dragDepthRef.current += 1
    setIsDragActive(true)
  }

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!hasFilesInDrag(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!hasFilesInDrag(event)) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDragActive(false)
    }
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!hasFilesInDrag(event)) return
    event.preventDefault()
    dragDepthRef.current = 0
    setIsDragActive(false)

    const files = Array.from(event.dataTransfer.files)
    const imageFile = files.find((file) => file.type.startsWith('image/'))
    if (imageFile) {
      void sendImageFile(imageFile)
    } else if (files.length > 0) {
      setSendError('Yalnızca resim dosyaları paylaşılabilir.')
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  const handleImageLoaded = () => {
    const container = listRef.current
    if (!container) return
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight
    if (distanceFromBottom < 240) {
      container.scrollTop = container.scrollHeight
    }
  }

  return (
    <>
      <aside
        className={`chat-panel${isOpen ? '' : ' chat-panel--hidden'}${isDragActive ? ' chat-panel--dragging' : ''}`}
        aria-label="Oda Sohbeti"
        aria-hidden={!isOpen}
        onPaste={handlePaste}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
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
          Mesajlar ve resimler sadece oda açıkken geçerlidir.
        </div>

        <div className="chat-messages" ref={listRef}>
          {timelineItems.length === 0 ? (
            <div className="chat-empty">
              Henüz mesaj yok. Mesaj yaz veya Ctrl+V ile resim yapıştır!
            </div>
          ) : (
            timelineItems.map((item) => (
              <div
                key={item.key}
                className={`chat-message${item.isOwn ? ' chat-message--own' : ''}`}
              >
                <div className="chat-message-meta">
                  <span className="chat-sender">
                    {item.senderName}
                    {item.isOwn ? ' (Sen)' : ''}
                  </span>
                  <span className="chat-time">
                    {formatTime(item.timestamp)}
                  </span>
                </div>
                {item.kind === 'text' ? (
                  <div className="chat-bubble">
                    {renderMessageContent(item.text)}
                  </div>
                ) : (
                  <div className="chat-bubble chat-bubble--image">
                    <button
                      type="button"
                      className="chat-image-btn"
                      onClick={() =>
                        setLightboxImage({
                          dataUrl: item.dataUrl,
                          sender: item.isOwn
                            ? `${item.senderName} (Sen)`
                            : item.senderName,
                          timestamp: item.timestamp,
                        })
                      }
                      title="Tam ekran büyüt"
                      aria-label={`${item.senderName} tarafından paylaşılan resmi büyüt`}
                    >
                      <img
                        src={item.dataUrl}
                        alt={`${item.senderName} tarafından paylaşılan resim`}
                        className="chat-image-preview"
                        onLoad={handleImageLoaded}
                      />
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {isDragActive && (
          <div className="chat-drop-overlay" aria-hidden="true">
            <div className="chat-drop-box">
              <ImageIcon />
              <span>Resmi buraya bırakarak paylaş</span>
            </div>
          </div>
        )}

        {sendError && (
          <div className="chat-error" role="alert">
            {sendError}
          </div>
        )}

        <div className="chat-input-bar">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="chat-file-input"
            onChange={handleFileInputChange}
            tabIndex={-1}
            aria-hidden="true"
          />
          <button
            type="button"
            className="btn-chat-image"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSendingImage}
            title="Resim gönder (veya Ctrl+V ile yapıştır)"
            aria-label="Resim ekle"
          >
            {isSendingImage ? (
              <span className="chat-image-spinner" aria-hidden="true" />
            ) : (
              <ImageIcon />
            )}
          </button>
          <textarea
            ref={inputRef}
            className="chat-textarea"
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Mesaj yaz veya resim yapıştır..."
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

      {lightboxImage && (
        <div
          className="chat-lightbox-backdrop"
          onClick={() => setLightboxImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Resim önizleme"
        >
          <div
            className="chat-lightbox-card"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="chat-lightbox-header">
              <div className="chat-lightbox-meta">
                <span className="chat-lightbox-sender">
                  {lightboxImage.sender}
                </span>
                <span className="chat-lightbox-time">
                  {formatTime(lightboxImage.timestamp)}
                </span>
              </div>
              <button
                type="button"
                className="btn-icon-close chat-lightbox-close"
                onClick={() => setLightboxImage(null)}
                aria-label="Önizlemeyi kapat"
              >
                <CloseIcon />
              </button>
            </div>
            <div className="chat-lightbox-body">
              <img
                src={lightboxImage.dataUrl}
                alt={`${lightboxImage.sender} tarafından paylaşılan resim`}
                className="chat-lightbox-img"
              />
            </div>
          </div>
        </div>
      )}
    </>
  )
}
