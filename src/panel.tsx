/**
 * MomAI Desktop — side panel: compact status of the latest run.
 * Uses the runs summary directly (no second detail fetch): status,
 * objective and run id are all in the summary. Renderer registration
 * lives in the page entry only (registering here duplicated it).
 */
import './register-cards'
import { navigateTo } from './registry-bridge'
import DesktopRunCard from './components/DesktopRunCard'
import { useDesktopRuns } from './hooks/useDesktopRun'
import { useI18n } from './hooks/useI18n'

export default function MomAIDesktopPanel() {
  const { t } = useI18n()
  const { runs, loading, error, refresh } = useDesktopRuns()
  const latest = runs.length > 0 ? runs[0] : null

  return (
    <div className="p-3 flex flex-col gap-2">
      {latest ? (
        <DesktopRunCard
          data={{
            runId: latest.id,
            status: latest.status,
            objective: latest.objective,
          }}
        />
      ) : loading ? (
        <p className="text-[12px] text-text-muted" role="status">
          {t('common.loading')}
        </p>
      ) : error ? (
        <div className="flex items-center gap-2" role="alert">
          <p className="text-[12px] text-text-muted">{t('common.loadError')}</p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="px-2.5 py-1 rounded-lg text-[11px] font-medium border border-border/30 text-text hover:bg-input/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            {t('common.retry')}
          </button>
        </div>
      ) : (
        <p className="text-[12px] text-text-muted">{t('run.noRuns')}</p>
      )}
      <button
        type="button"
        onClick={() => navigateTo('/extensions/momai-desktop')}
        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent/90 text-bg hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        {t('card.openPage')}
      </button>
    </div>
  )
}
