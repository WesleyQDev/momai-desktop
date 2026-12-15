/**
 * One history row: summary always visible, replay + timeline on expand.
 * Loading and error states are distinct from empty content, with retry.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import type { DesktopRunSummary } from '../services/desktop-api'
import { getFrames, type ReplayFrame } from '../services/desktop-api'
import { useDesktopRun } from '../hooks/useDesktopRun'
import { stepsLabel, useI18n } from '../hooks/useI18n'
import { runStatusLabel } from './runStatus'
import RunReplay from './RunReplay'
import RunTimeline from './RunTimeline'

export default function HistoryRow({ run }: { run: DesktopRunSummary }) {
  const { t } = useI18n()
  const regionId = useId()
  const [expanded, setExpanded] = useState(false)
  const [frames, setFrames] = useState<ReplayFrame[]>([])
  const [truncated, setTruncated] = useState(false)
  const [framesLoading, setFramesLoading] = useState(false)
  const [framesError, setFramesError] = useState(false)
  const {
    run: detail,
    loading: detailLoading,
    error: detailError,
    stopping,
    stopError,
    stop,
    refresh: refreshDetail,
  } = useDesktopRun(expanded ? run.id : null)

  const loadFrames = useCallback(() => {
    let cancelled = false
    setFramesLoading(true)
    setFramesError(false)
    getFrames(run.id)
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
  }, [run.id])

  useEffect(() => {
    setFrames([])
    setTruncated(false)
    setFramesError(false)
    if (!expanded) return
    return loadFrames()
  }, [expanded, loadFrames])

  const retry = useCallback(() => {
    void refreshDetail()
    loadFrames()
  }, [refreshDetail, loadFrames])

  const steps = detail ? detail.steps : []
  const status = detail ? detail.status : run.status
  const totalSteps = detail ? detail.totalSteps : run.totalSteps

  return (
    <div className="rounded-lg border border-border/30 bg-card overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        aria-expanded={expanded}
        aria-controls={regionId}
        className="w-full text-left px-3 py-2 hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-medium text-text truncate flex-1">
            {run.objective || run.id}
          </span>
          <span className="text-[10px] text-text-muted shrink-0">{runStatusLabel(status, t)}</span>
          <span className="text-[10px] text-text-muted shrink-0">{stepsLabel(totalSteps, t)}</span>
        </div>
      </button>
      {expanded ? (
        <div
          id={regionId}
          className="px-3 pb-3 flex flex-col gap-3 border-t border-border/30 pt-3"
        >
          {detailLoading && !detail ? (
            <p className="text-[12px] text-text-muted" role="status">
              {t('common.loading')}
            </p>
          ) : detailError && !detail ? (
            <div className="flex items-center gap-2" role="alert">
              <p className="text-[12px] text-text-muted">{t('common.loadError')}</p>
              <button
                type="button"
                onClick={retry}
                className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-border/40 text-text hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                {t('common.retry')}
              </button>
            </div>
          ) : (
            <>
              {framesLoading && frames.length === 0 ? (
                <p className="text-[12px] text-text-muted" role="status">
                  {t('common.loading')}
                </p>
              ) : framesError ? (
                <div className="flex items-center gap-2" role="alert">
                  <p className="text-[12px] text-text-muted">{t('common.loadError')}</p>
                  <button
                    type="button"
                    onClick={retry}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-border/40 text-text hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    {t('common.retry')}
                  </button>
                </div>
              ) : (
                <RunReplay frames={frames} truncated={truncated} runId={run.id} />
              )}
              <RunTimeline steps={steps} totalSteps={totalSteps} />
            </>
          )}
          {status === 'active' ? (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                disabled={stopping}
                onClick={stop}
                className="self-start px-3 py-1.5 rounded-lg text-xs font-semibold border border-border/30 text-text-muted hover:text-text hover:bg-input/60 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                {stopping ? t('run.stopping') : t('run.stop')}
              </button>
              {stopError ? (
                <p className="text-[11px] text-error" role="alert">
                  {t('common.loadError')}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
