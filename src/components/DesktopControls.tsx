/**
 * Fields of one settings section. The page owns the section list and the
 * view chrome (back button, title), so the component renders only the fields
 * of the requested view plus the save action.
 *
 * Load/save failures surface as inline alerts instead of being swallowed.
 * (Settings loading gating, field validation and range policy belong to
 * the settings work package; this component only displays errors.)
 */
import { useEffect, useState } from 'react'
import { readSettings, writeSettings } from '../services/desktop-api'
import { useI18n } from '../hooks/useI18n'
import {
  buildSettingsPatch,
  formStateFromSettings,
  initialFormState,
  validateControls,
  type ControlsFormState,
  type ControlsView,
} from './desktopControlsModel'

export type { ControlsView } from './desktopControlsModel'

const FIELD_BASE =
  'px-3 py-2 rounded-lg bg-input border border-border text-xs font-mono text-text placeholder:text-text-muted focus:outline-none focus:border-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70'
const TEXT_FIELD = `w-full ${FIELD_BASE}`
const NUM_FIELD = `mdx-input-num ${FIELD_BASE}`
const BUTTON =
  'px-4 py-2 rounded-lg text-xs font-semibold bg-input hover:bg-input/80 border border-border text-text disabled:opacity-40 transition-colors shrink-0'

export default function DesktopControls({ view }: { view: ControlsView }) {
  const { t } = useI18n()
  const [form, setForm] = useState<ControlsFormState>(initialFormState)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoaded(false)
    setLoadError(false)
    readSettings()
      .then((settings) => {
        if (cancelled) return
        if (!settings) {
          setLoadError(true)
          return
        }
        setForm(formStateFromSettings(settings))
        setLoaded(true)
      })
      .catch(() => {
        if (cancelled) return
        setLoadError(true)
      })
    return () => {
      cancelled = true
    }
  }, [reloadToken])

  const updateForm = (patch: Partial<ControlsFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }))
    setSaved(false)
    setSaveError(false)
  }

  const validation = validateControls(view, form)
  const saveDisabled = saving || !loaded || loadError || !validation.valid

  const handleSave = async () => {
    if (saveDisabled) return
    setSaving(true)
    setSaved(false)
    setSaveError(false)
    try {
      const next = await writeSettings(buildSettingsPatch(view, form))
      if (next) {
        setForm((prev) => ({ ...prev, ...formStateFromSettings(next) }))
        setSaved(true)
        setTimeout(() => setSaved(false), 2000)
      } else {
        setSaveError(true)
      }
    } catch {
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }

  if (!loaded && !loadError) {
    return (
      <div className="mdx-settings">
        <p role="status" className="text-xs text-text-muted">
          {t('controls.loading')}
        </p>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="mdx-settings">
        <p role="alert" className="text-xs text-error">
          {t('controls.loadError')}
        </p>
        <div className="mdx-actions">
          <button
            type="button"
            onClick={() => setReloadToken((n) => n + 1)}
            className={BUTTON}
          >
            {t('controls.retry')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="mdx-settings">
      {view === 'limits' ? (
        <>
          <label className="mdx-row">
            <span className="text-sm text-text">{t('controls.maxSteps')}</span>
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              value={form.maxSteps}
              aria-invalid={validation.maxStepsInvalid || undefined}
              onChange={(e) => updateForm({ maxSteps: e.target.value })}
              className={NUM_FIELD}
            />
          </label>
          {validation.maxStepsInvalid ? (
            <p role="alert" className="text-xs text-error">
              {t('controls.maxStepsError')}
            </p>
          ) : null}
          <label className="mdx-row">
            <span className="text-sm text-text">{t('controls.maxMinutes')}</span>
            <input
              type="number"
              min={0}
              max={120}
              step={1}
              value={form.maxMinutes}
              aria-invalid={validation.maxMinutesInvalid || undefined}
              onChange={(e) => updateForm({ maxMinutes: e.target.value })}
              className={NUM_FIELD}
            />
          </label>
          {validation.maxMinutesInvalid ? (
            <p role="alert" className="text-xs text-error">
              {t('controls.maxMinutesError')}
            </p>
          ) : null}
          <p className="text-xs text-text-muted">{t('controls.limitsHint')}</p>
        </>
      ) : null}

      {view === 'apps' ? (
        <>
          <input
            type="text"
            aria-label={t('controls.group.apps')}
            value={form.allowlist}
            onChange={(e) => updateForm({ allowlist: e.target.value })}
            placeholder="notepad, chrome"
            className={TEXT_FIELD}
          />
          <p className="text-xs text-text-muted">{t('controls.allowlistHint')}</p>
        </>
      ) : null}

      {view === 'safety' ? (
        <>
          <label className="mdx-toggle">
            <span className="mdx-toggle-text">
              <span className="text-sm text-text">{t('controls.safeStop')}</span>
              <span className="text-xs text-text-muted">{t('controls.safeStopHint')}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="mdx-switch"
              checked={form.safeStop}
              onChange={(e) => updateForm({ safeStop: e.target.checked })}
            />
          </label>
          <label className="mdx-toggle">
            <span className="mdx-toggle-text">
              <span className="text-sm text-text">{t('controls.visuals')}</span>
              <span className="text-xs text-text-muted">{t('controls.visualsHint')}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="mdx-switch"
              checked={form.visuals}
              onChange={(e) => updateForm({ visuals: e.target.checked })}
            />
          </label>
          <label className="mdx-toggle">
            <span className="mdx-toggle-text">
              <span className="text-sm text-text">{t('controls.backgroundOnly')}</span>
              <span className="text-xs text-text-muted">{t('controls.backgroundOnlyHint')}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="mdx-switch"
              checked={form.backgroundOnly}
              onChange={(e) => updateForm({ backgroundOnly: e.target.checked })}
            />
          </label>
          <label className="mdx-toggle">
            <span className="mdx-toggle-text">
              <span className="text-sm text-text">{t('controls.askBeforeForeground')}</span>
              <span className="text-xs text-text-muted">{t('controls.askBeforeForegroundHint')}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="mdx-switch"
              checked={form.askBeforeForeground}
              onChange={(e) => updateForm({ askBeforeForeground: e.target.checked })}
            />
          </label>
        </>
      ) : null}

      {saveError ? (
        <p className="text-xs text-error" role="alert">
          {t('controls.saveError')}
        </p>
      ) : null}

      <div className="mdx-actions">
        {saved ? <span className="text-xs text-text-muted">{t('controls.saved')}</span> : null}
        <button
          type="button"
          disabled={saveDisabled}
          onClick={handleSave}
          className={BUTTON}
        >
          {t('controls.save')}
        </button>
      </div>
    </div>
  )
}
