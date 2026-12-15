/**
 * GIF-style replay: one screenshot per tool call, each with its caption
 * (step label + app context). `player` renders the studio layout used by the
 * page — screen + caption and a transport bar with the step filmstrip —
 * while the default keeps the rounded inline card used by history rows.
 *
 * Playback position belongs to the run, not to the latest fetch: frames are
 * deduped by timestamp and the selection/playing state is preserved across
 * same-run refreshes (only a runId change resets), following the selected
 * frame by timestamp when the list shifts. Autoplay honors reduced-motion
 * and pauses on hover/focus. Player CSS is co-located here because the
 * chat-card context has no page stylesheet.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReplayFrame } from '../services/desktop-api'
import { useI18n } from '../hooks/useI18n'
import { prefersReducedMotion, usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion'

const IMAGE_MS = 1500

const PLAYER_CSS = `
.mdx-screen {
  background: rgb(var(--bg-input) / 0.35);
}
.mdx-screen-img {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 16 / 9;
  max-height: 340px;
  object-fit: contain;
}
.mdx-caption {
  padding: 0.5rem 0.8rem;
  border-top: 1px solid rgb(var(--border) / 0.4);
}
.mdx-transport {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 0.8rem;
  border-top: 1px solid rgb(var(--border) / 0.5);
}
.mdx-strip {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 2px 1px;
}
.mdx-strip::-webkit-scrollbar {
  height: 0;
  display: none;
}
.mdx-thumb {
  flex-shrink: 0;
  width: 46px;
  height: 26px;
  padding: 0;
  border-radius: 5px;
  overflow: hidden;
  border: 1px solid rgb(var(--border) / 0.6);
  background: rgb(var(--bg-input) / 0.6);
  opacity: 0.55;
  cursor: pointer;
  transition: opacity 0.15s ease, box-shadow 0.15s ease;
}
.mdx-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mdx-thumb:hover {
  opacity: 0.9;
}
.mdx-thumb--current {
  opacity: 1;
  box-shadow: 0 0 0 1px rgb(var(--accent));
}
.mdx-thumb:focus-visible,
.mdx-screen-img:focus-visible {
  outline: 2px solid rgb(var(--accent));
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .mdx-thumb { transition: none; }
}
[data-a11y-motion='reduced'] .mdx-thumb { transition: none; }
`

/** Dedupes frames by timestamp, keeping the first occurrence. */
export function dedupeFrames(frames: ReplayFrame[]): ReplayFrame[] {
  const seen = new Set<string>()
  const unique: ReplayFrame[] = []
  frames.forEach((frame, i) => {
    if (!frame || typeof frame.dataUrl !== 'string' || frame.dataUrl.length === 0) return
    const key = frame.ts ? `ts:${frame.ts}` : `idx:${i}`
    if (seen.has(key)) return
    seen.add(key)
    unique.push(frame)
  })
  return unique
}

export default function RunReplay({
  frames,
  truncated,
  player = false,
  runId,
}: {
  frames: ReplayFrame[]
  truncated?: boolean
  player?: boolean
  runId?: string
}) {
  const { t } = useI18n()
  const reducedMotion = usePrefersReducedMotion()
  const uniqueFrames = useMemo(() => dedupeFrames(frames || []), [frames])
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(() => !prefersReducedMotion())
  const [hoverPaused, setHoverPaused] = useState(false)
  const [focusPaused, setFocusPaused] = useState(false)
  const stripRef = useRef<HTMLDivElement | null>(null)
  const indexRef = useRef(index)
  indexRef.current = index
  const prevFramesRef = useRef<ReplayFrame[]>([])
  const prevRunIdRef = useRef(runId)

  // Reset playback only when the run changes. Same-run refreshes preserve
  // index/playing, following the selected frame by timestamp if it moved.
  useEffect(() => {
    const isNewRun = runId !== undefined && prevRunIdRef.current !== undefined && runId !== prevRunIdRef.current
    if (isNewRun) {
      setIndex(0)
      setPlaying(!prefersReducedMotion())
    } else {
      const prev = prevFramesRef.current
      const selected = prev[Math.min(indexRef.current, Math.max(prev.length - 1, 0))]
      if (selected?.ts) {
        const nextIndex = uniqueFrames.findIndex((f) => f.ts === selected.ts)
        if (nextIndex >= 0 && nextIndex !== indexRef.current) setIndex(nextIndex)
      }
      if (indexRef.current >= uniqueFrames.length) {
        setIndex(Math.max(0, uniqueFrames.length - 1))
      }
    }
    prevFramesRef.current = uniqueFrames
    prevRunIdRef.current = runId
  }, [uniqueFrames, runId])

  // Reduced motion stops autoplay whenever it turns on.
  useEffect(() => {
    if (reducedMotion) setPlaying(false)
  }, [reducedMotion])

  const autoplay = playing && !reducedMotion && !hoverPaused && !focusPaused

  useEffect(() => {
    if (!autoplay || uniqueFrames.length < 2) return
    const timer = setTimeout(() => {
      setIndex((i) => (i + 1) % uniqueFrames.length)
    }, IMAGE_MS)
    return () => clearTimeout(timer)
  }, [autoplay, index, uniqueFrames.length])

  // Keep the current thumbnail in view without touching any other scroller.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const current = strip.querySelector<HTMLElement>('.mdx-thumb--current')
    if (!current) return
    const target = current.offsetLeft - (strip.clientWidth - current.clientWidth) / 2
    strip.scrollTo({ left: Math.max(0, target) })
  }, [index])

  const go = useCallback(
    (delta: number) => {
      setPlaying(false)
      setIndex((i) => (i + delta + uniqueFrames.length) % Math.max(uniqueFrames.length, 1))
    },
    [uniqueFrames.length]
  )

  const select = useCallback((next: number) => {
    setPlaying(false)
    setIndex(next)
  }, [])

  const pauseHandlers = {
    onMouseEnter: () => setHoverPaused(true),
    onMouseLeave: () => setHoverPaused(false),
    onFocus: () => setFocusPaused(true),
    onBlur: () => setFocusPaused(false),
  }

  if (!uniqueFrames || uniqueFrames.length === 0) {
    return <p className="text-[12px] text-text-muted">{t('replay.empty')}</p>
  }
  const safeIndex = Math.min(index, uniqueFrames.length - 1)
  const current = uniqueFrames[safeIndex]
  const counter = `${safeIndex + 1}/${uniqueFrames.length}${
    truncated === true ? ` • ${t('replay.truncated')}` : ''
  }`
  const altFor = (frame: ReplayFrame, i: number) =>
    frame.label || frame.subtitle || `${t('replay.frame')} ${i + 1}`

  const caption = (current.label || current.subtitle) && (
    <div className={player ? 'mdx-caption' : 'px-3 py-2 border-t border-border/40'}>
      {current.label && (
        <p className="text-[12px] font-semibold text-text truncate" title={current.label}>
          {current.label}
        </p>
      )}
      {current.subtitle && (
        <p className="text-[11px] text-text-muted truncate" title={current.subtitle}>
          {current.subtitle}
        </p>
      )}
    </div>
  )

  const transport = (
    <div className="flex items-center gap-2 flex-shrink-0">
      <button
        type="button"
        onClick={() => go(-1)}
        aria-label={t('replay.previous')}
        className="px-2.5 py-1 rounded-lg text-xs border border-border/40 text-text-muted hover:text-text hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        ‹
      </button>
      <button
        type="button"
        onClick={() => setPlaying((p) => !p)}
        aria-pressed={playing}
        className="px-3 py-1 rounded-lg text-xs font-semibold bg-accent/90 text-bg hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        {playing ? t('replay.pause') : t('replay.play')}
      </button>
      <button
        type="button"
        onClick={() => go(1)}
        aria-label={t('replay.next')}
        className="px-2.5 py-1 rounded-lg text-xs border border-border/40 text-text-muted hover:text-text hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        ›
      </button>
    </div>
  )

  if (player) {
    return (
      <div className="flex flex-col" {...pauseHandlers}>
        <style>{PLAYER_CSS}</style>
        <div className="mdx-screen">
          <img src={current.dataUrl} alt={altFor(current, safeIndex)} className="mdx-screen-img" />
          {caption}
        </div>
        <div className="mdx-transport">
          {transport}
          {uniqueFrames.length > 1 ? (
            <div className="mdx-strip" ref={stripRef} role="group" aria-label={t('replay.title')}>
              {uniqueFrames.map((frame, i) => (
                <button
                  key={`${frame.ts || 'frame'}-${i}`}
                  type="button"
                  onClick={() => select(i)}
                  aria-label={`${t('replay.frame')} ${i + 1}/${uniqueFrames.length}`}
                  aria-current={i === safeIndex ? true : undefined}
                  className={`mdx-thumb${i === safeIndex ? ' mdx-thumb--current' : ''}`}
                >
                  <img src={frame.dataUrl} alt="" />
                </button>
              ))}
            </div>
          ) : (
            <span className="flex-1" />
          )}
          <p className="text-xs text-text-muted tabular-nums flex-shrink-0">{counter}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2" {...pauseHandlers}>
      <div className="rounded-xl overflow-hidden border border-border/40 bg-input/40">
        <img
          src={current.dataUrl}
          alt={altFor(current, safeIndex)}
          className="w-full block object-cover"
          style={{ aspectRatio: '16 / 9' }}
        />
        {caption}
      </div>
      <p className="text-[12px] text-text-muted">{counter}</p>
      {transport}
    </div>
  )
}
