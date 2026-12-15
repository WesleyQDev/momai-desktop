/**
 * Replay studio: the latest run inside a window-like frame — chrome bar with
 * the objective and status, the screen frames with their caption, and the
 * transport bar with the step filmstrip. Rendered only when a run exists.
 * Loading and error states are distinct from the empty-replay message.
 */
import { useCallback, useEffect, useState } from 'react'
import { getFrames, type DesktopRunSummary, type ReplayFrame } from '../services/desktop-api'
import { useDesktopRun } from '../hooks/useDesktopRun'
import { stepsLabel, useI18n } from '../hooks/useI18n'
import { runStatusChipKind, runStatusLabel } from './runStatus'
import { sanitizeInlineSvg } from './safeSvg'
import RunReplay from './RunReplay'

export default function ReplayCard({
  runs,
  icon,
}: {
  runs: DesktopRunSummary[]
  icon?: string
}) {
  const { t } = useI18n()
  const latest = runs.length > 0 ? runs[0] : null
  const latestId = latest ? latest.id : null
  const { run, loading, error, stopping, stopError, stop, refresh } = useDesktopRun(latestId)
  const [frames, setFrames] = useState<ReplayFrame[]>([])
  const [truncated, setTruncated] = useState(false)
  const [framesLoading, setFramesLoading] = useState(false)
  const [framesError, setFramesError] = useState(false)
  const totalSteps = run ? run.totalSteps : 0
  const safeIcon = sanitizeInlineSvg(icon)

  const loadFrames = useCallback(() => {
    let cancelled = false
    if (!latestId) {
      setFrames([])
      setTruncated(false)
      setFramesLoading(false)
      setFramesError(false)
      return () => {
        cancelled = true
      }
    }
    setFramesLoading(true)
    setFramesError(false)
    getFrames(latestId)
      .then((result) => {
        if (cancelled) return
        setFrames(Array.isArray(result.frames) ? result.frames : [])
        setTruncated(result.truncated === true)
      })
      .catch(() => {
        if (!cancelled) setFramesError(true)
      })
      .finally(() => {
        if (!cancelled) setFramesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [latestId])

  // Reloads when the live run gains a step, so the screen follows the run
  // without a second frame poller.
  useEffect(() => loadFrames(), [loadFrames, totalSteps])

  const retry = useCallback(() => {
    void refresh()
    loadFrames()
  }, [refresh, loadFrames])

  if (!latest) return null

  const status = run ? run.status : latest.status
  const kind = runStatusChipKind(status)
  const objective = (run && run.objective) || latest.objective || latest.id
  const steps = run ? run.totalSteps : latest.totalSteps

  return (
    <div className="mdx-frame">
      <div className="mdx-chrome">
        {safeIcon ? (
          <span className="mdx-chrome-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: safeIcon }} />
        ) : null}
        <span className="text-xs text-text truncate flex-1">{objective}</span>
        <span className="text-xs text-text-muted flex-shrink-0">{stepsLabel(steps, t)}</span>
        <span className={`mdx-chip mdx-chip--${kind}`}>
          {kind === 'active' ? <span className="mdx-live-dot" aria-hidden="true" /> : null}
          {runStatusLabel(status, t)}
        </span>
        {status === 'active' ? (
          <button
            type="button"
            disabled={stopping}
            onClick={stop}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-border/40 text-text-muted hover:text-text hover:bg-input/60 disabled:opacity-50 flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            {stopping ? t('run.stopping') : t('run.stop')}
          </button>
        ) : null}
      </div>
      {stopError ? (
        <p className="px-3 py-1.5 text-[11px] text-error border-t border-border/40" role="alert">
          {t('common.loadError')}
        </p>
      ) : null}
      {frames.length > 0 ? (
        <RunReplay frames={frames} truncated={truncated} player runId={latest.id} />
      ) : error && !run ? (
        <div className="mdx-screen flex items-center justify-center gap-2 p-6 text-center" role="alert">
          <p className="text-xs text-text-muted">{t('common.loadError')}</p>
          <button
            type="button"
            onClick={retry}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-border/40 text-text hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            {t('common.retry')}
          </button>
        </div>
      ) : framesError ? (
        <div className="mdx-screen flex items-center justify-center gap-2 p-6 text-center" role="alert">
          <p className="text-xs text-text-muted">{t('common.loadError')}</p>
          <button
            type="button"
            onClick={retry}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-border/40 text-text hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            {t('common.retry')}
          </button>
        </div>
      ) : loading || framesLoading ? (
        <div className="mdx-screen flex items-center justify-center p-6 text-center">
          <p className="text-xs text-text-muted" role="status">
            {t('common.loading')}
          </p>
        </div>
      ) : (
        <div className="mdx-screen flex items-center justify-center p-6 text-center">
          <p className="text-xs text-text-muted">{t('replay.empty')}</p>
        </div>
      )}
    </div>
  )
}
