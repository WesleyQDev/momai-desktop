/**
 * Step-by-step timeline of one desktop run: an ordered list whose markers
 * are never color-only (error/pending carry text), with locale-formatted
 * timestamps and a truncation note when the worker returned only the
 * last steps of a longer run.
 */
import type { RunStep } from '../services/desktop-api'
import { useI18n } from '../hooks/useI18n'

function stepDot(kind: string): string {
  if (kind === 'action') return 'bg-accent/70'
  if (kind === 'error') return 'bg-error/80'
  if (kind === 'pending') return 'bg-card border border-border'
  return 'bg-border/40'
}

function formatStepTime(ts: string, locale: string): string | null {
  if (!ts) return null
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return null
  try {
    return date.toLocaleTimeString(locale)
  } catch {
    return date.toLocaleTimeString()
  }
}

export default function RunTimeline({
  steps,
  totalSteps,
}: {
  steps: RunStep[]
  totalSteps?: number
}) {
  const { t, locale } = useI18n()
  if (!steps || steps.length === 0) {
    return <p className="text-[12px] text-text-muted">{t('run.noSteps')}</p>
  }
  const total = typeof totalSteps === 'number' && totalSteps > steps.length ? totalSteps : steps.length
  return (
    <div className="flex flex-col ml-1 relative">
      <div className="absolute left-[7px] top-4 bottom-4 w-[2px] bg-border/20 rounded-full" aria-hidden="true" />
      <ol className="m-0 p-0 list-none">
        {steps.map((step, idx) => {
          const time = formatStepTime(step.ts, locale)
          const markerLabel =
            step.kind === 'error' ? t('run.error') : step.kind === 'pending' ? t('run.pending') : null
          return (
            <li
              key={`${step.ts || idx}-${idx}`}
              className="flex items-start gap-3 mb-3 last:mb-0 relative z-10"
            >
              <div
                className={`mt-1 w-[16px] h-[16px] rounded-full flex-shrink-0 border border-border/30 ${stepDot(step.kind)}`}
                aria-hidden="true"
              />
              <div className="flex flex-col min-w-0 pt-[1px]">
                <span className="text-[13px] text-text leading-snug">
                  {markerLabel ? (
                    <span className="sr-only">{markerLabel}: </span>
                  ) : null}
                  {step.label}
                </span>
                {time ? (
                  <time dateTime={step.ts} className="text-[10px] text-text-muted font-mono">
                    {time}
                  </time>
                ) : null}
              </div>
            </li>
          )
        })}
      </ol>
      {total > steps.length ? (
        <p className="text-[11px] text-text-muted mt-2">
          {t('run.stepsTruncated', { shown: steps.length, total })}
        </p>
      ) : null}
    </div>
  )
}
