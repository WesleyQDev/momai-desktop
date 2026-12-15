/**
 * Chat card for `desktop_show_image`: every print is rendered as its OWN card
 * (full width, uncropped) instead of one cramped scrollable list, and clicking
 * one opens the full view. Registered as `momai-desktop-image`.
 *
 * The full view portals into the host overlay root when available
 * (`sdk.ui.overlayRoot()`, absolutely positioned inside it) and falls back
 * to `document.body`. It traps focus, autofocuses the close button, locks
 * body scroll, returns focus to the thumbnail on close, and uses theme
 * tokens for the scrim instead of hardcoded colors/z-index.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getSDK } from 'momai:sdk'
import { useI18n } from '../hooks/useI18n'

export interface ShownImage {
  url: string
  label?: string
}

interface ImageCardData {
  title?: string
  images?: ShownImage[]
}

const ExpandIcon = ({ className = '' }: { className?: string }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </svg>
)

const CloseIcon = ({ className = '' }: { className?: string }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
)

function resolveOverlayContainer(): { container: HTMLElement; inHostOverlay: boolean } {
  try {
    const root = getSDK()?.ui?.overlayRoot?.()
    if (root) return { container: root, inHostOverlay: true }
  } catch {
    /* SDK unavailable: fall back to body */
  }
  return { container: document.body, inHostOverlay: false }
}

/** Full-area view of one print; closes on click, Esc or the close button. */
function FullView({ image, onClose }: { image: ShownImage; onClose: () => void }) {
  const { t } = useI18n()
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const [overlay] = useState(resolveOverlayContainer)

  useEffect(() => {
    closeRef.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => !el.hasAttribute('disabled'))
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [onClose])

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={image.label || t('image.label')}
      className={`${
        overlay.inHostOverlay ? 'absolute inset-0' : 'fixed inset-0 z-50'
      } flex items-center justify-center bg-bg/80 p-4 backdrop-blur-sm`}
      onClick={onClose}
    >
      <img
        src={image.url}
        alt={image.label || t('image.label')}
        className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      />
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label={t('image.close')}
        className="absolute top-4 right-4 rounded-lg bg-card p-2 text-text shadow-xl transition-colors hover:bg-input focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        <CloseIcon className="h-5 w-5" />
      </button>
    </div>,
    overlay.container
  )
}

export default function ImageCard({ data }: { data?: ImageCardData }) {
  const { t } = useI18n()
  const images = (Array.isArray(data?.images) ? data!.images : []).filter(
    (image) => image && typeof image.url === 'string' && image.url.length > 0
  )
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const triggerRefs = useRef<Array<HTMLButtonElement | null>>([])

  if (images.length === 0) return null

  const opened = openIndex === null ? null : images[openIndex] || null

  const closeAndReturnFocus = () => {
    const returnTo = openIndex === null ? null : triggerRefs.current[openIndex]
    // Focus first (synchronously) so unmounting the dialog cannot drop
    // focus to <body> before the return lands.
    returnTo?.focus()
    setOpenIndex(null)
  }

  return (
    <div className="my-2 flex flex-col gap-2">
      {data?.title ? <p className="text-[12px] font-semibold text-text">{data.title}</p> : null}
      {images.map((image, index) => (
        <button
          key={`${image.url.slice(-32)}-${index}`}
          ref={(el) => {
            triggerRefs.current[index] = el
          }}
          type="button"
          onClick={() => setOpenIndex(index)}
          aria-label={image.label || t('image.open')}
          className="group relative block w-full cursor-zoom-in overflow-hidden rounded-2xl border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        >
          <img
            src={image.url}
            alt={image.label || ''}
            className="max-h-[70vh] w-full bg-input/30 object-contain"
          />
          <span
            className="absolute top-2 right-2 rounded-lg bg-card/85 p-1.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            aria-hidden="true"
          >
            <ExpandIcon className="h-4 w-4 text-text-muted" />
          </span>
        </button>
      ))}
      {opened ? <FullView image={opened} onClose={closeAndReturnFocus} /> : null}
    </div>
  )
}
