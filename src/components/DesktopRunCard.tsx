/**
 * Final run card (shown once, when the task ends): the replay autoplayed
 * like a GIF — one captioned screenshot per tool call. The image is a real
 * button that opens the page; autoplay honors reduced-motion and pauses
 * on hover/focus.
 */
import { useEffect, useState } from 'react'
import { navigateTo } from '../registry-bridge'
import { getFrames, type ReplayFrame } from '../services/desktop-api'
import { useI18n } from '../hooks/useI18n'
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion'
import { runStatusLabel } from './runStatus'

interface RunCardData {
  runId?: string
  status?: string
  objective?: string
  previewThumb?: string
  screenOpaque?: boolean
}

const IMAGE_MS = 1500

export default function DesktopRunCard({ data }: { data?: RunCardData }) {
  const { t } = useI18n()
  const reducedMotion = usePrefersReducedMotion()
  const [slides, setSlides] = useState<ReplayFrame[]>([])
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)

  const runId = data?.runId
  const fallback = data?.previewThumb

  useEffect(() => {
    let cancelled = false
    setSlides([])
    setIndex(0)
    if (!runId) return
    getFrames(runId)
      .then(({ frames: list }) => {
        if (cancelled) return
        const usable = (list || []).filter(
          (f) => f && typeof f.dataUrl === 'string' && f.dataUrl.length > 0
        )
        if (usable.length > 0) {
          setSlides(usable)
        } else if (fallback) {
          setSlides([{ kind: 'image', label: '', subtitle: '', ts: '', dataUrl: fallback }])
        }
      })
      .catch(() => {
        if (!cancelled && fallback) {
          setSlides([{ kind: 'image', label: '', subtitle: '', ts: '', dataUrl: fallback }])
        }
      })
    return () => {
      cancelled = true
    }
  }, [runId, fallback])

  useEffect(() => {
    if (slides.length < 2 || paused || reducedMotion) return
    const timer = setTimeout(() => {
      setIndex((i) => (i + 1) % slides.length)
    }, IMAGE_MS)
    return () => clearTimeout(timer)
  }, [slides, index, paused, reducedMotion])

  if (!data || !runId) return null

  const current = slides.length > 0 ? slides[Math.min(index, slides.length - 1)] : null
  const status = String(data.status || 'done')
  const objective = data.objective || 'MomAI Desktop'
  const currentAlt =
    current?.label || current?.subtitle || `${t('replay.frame')} ${Math.min(index, slides.length - 1) + 1}`

  return (
    <div
      className="my-2 rounded-2xl bg-card border border-border overflow-hidden"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {current ? (
        <button
          type="button"
          onClick={() => navigateTo('/extensions/momai-desktop')}
          aria-label={`${t('card.openPage')}: ${objective}`}
          className="block w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        >
          <img src={current.dataUrl} alt={currentAlt} className="w-full aspect-video object-cover" />
          {current.label ? (
            <p className="px-4 pt-2 text-[12px] font-semibold text-text truncate" title={current.label}>
              {current.label}
            </p>
          ) : null}
        </button>
      ) : null}
      <p className="px-4 py-2 text-[12px] text-text truncate" title={objective}>
        {objective}
        <span className="text-text-muted"> • {runStatusLabel(status, t)}</span>
      </p>
      {data.screenOpaque === true ? (
        <p className="px-4 pb-2 text-[11px] text-text-muted">{t('card.opaqueHint')}</p>
      ) : null}
    </div>
  )
}
