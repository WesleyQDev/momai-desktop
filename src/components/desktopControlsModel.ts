/**
 * Pure state, validation and section-patch helpers for DesktopControls.
 * Kept free of React/DOM so the load/save rules stay unit-testable in Node.
 */

export type ControlsView = 'overview' | 'limits' | 'apps' | 'safety'

export interface SettingsLike {
  allowedApps?: string[] | null
  recordVisuals?: boolean | null
  maxSteps?: number | null
  maxRunMinutes?: number | null
  safeStop?: boolean | null
  backgroundOnly?: boolean | null
  askBeforeForeground?: boolean | null
}

export interface ControlsFormState {
  allowlist: string
  visuals: boolean
  safeStop: boolean
  backgroundOnly: boolean
  askBeforeForeground: boolean
  maxSteps: string
  maxMinutes: string
}

export interface ControlsValidation {
  valid: boolean
  maxStepsInvalid: boolean
  maxMinutesInvalid: boolean
}

export interface SettingsPatch {
  allowedApps?: string[]
  recordVisuals?: boolean
  maxSteps?: number
  maxRunMinutes?: number
  safeStop?: boolean
  backgroundOnly?: boolean
  askBeforeForeground?: boolean
}

export const MAX_STEPS_MIN = 1
export const MAX_STEPS_MAX = 100
export const MAX_MINUTES_MIN = 0
export const MAX_MINUTES_MAX = 120

export function initialFormState(): ControlsFormState {
  return {
    allowlist: '',
    visuals: true,
    safeStop: true,
    backgroundOnly: false,
    askBeforeForeground: true,
    maxSteps: '50',
    maxMinutes: '10',
  }
}

export function formStateFromSettings(
  settings: SettingsLike | null | undefined
): ControlsFormState {
  const s = settings && typeof settings === 'object' ? settings : {}
  return {
    allowlist: (Array.isArray(s.allowedApps) ? s.allowedApps : []).join(', '),
    visuals: s.recordVisuals !== false,
    safeStop: s.safeStop !== false,
    backgroundOnly: s.backgroundOnly === true,
    askBeforeForeground: s.askBeforeForeground !== false,
    maxSteps: String(s.maxSteps ?? 50),
    maxMinutes: String(s.maxRunMinutes ?? 10),
  }
}

export function isValidIntegerInRange(
  raw: string,
  min: number,
  max: number
): boolean {
  const text = String(raw ?? '').trim()
  if (!/^\d+$/.test(text)) return false
  const value = Number(text)
  return Number.isInteger(value) && value >= min && value <= max
}

export function validateControls(
  view: ControlsView,
  state: ControlsFormState
): ControlsValidation {
  const maxStepsInvalid =
    view === 'limits' &&
    !isValidIntegerInRange(state.maxSteps, MAX_STEPS_MIN, MAX_STEPS_MAX)
  const maxMinutesInvalid =
    view === 'limits' &&
    !isValidIntegerInRange(state.maxMinutes, MAX_MINUTES_MIN, MAX_MINUTES_MAX)
  return {
    valid: !maxStepsInvalid && !maxMinutesInvalid,
    maxStepsInvalid,
    maxMinutesInvalid,
  }
}

export function parseAllowlist(raw: string): string[] {
  return String(raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * Sends only the fields owned by the current section. The worker merges the
 * patch onto the stored settings, so untouched sections keep their values.
 */
export function buildSettingsPatch(
  view: ControlsView,
  state: ControlsFormState
): SettingsPatch {
  if (view === 'limits') {
    return {
      maxSteps: Number(String(state.maxSteps).trim()),
      maxRunMinutes: Number(String(state.maxMinutes).trim()),
    }
  }
  if (view === 'apps') {
    return { allowedApps: parseAllowlist(state.allowlist) }
  }
  if (view === 'safety') {
    return {
      recordVisuals: state.visuals,
      safeStop: state.safeStop,
      backgroundOnly: state.backgroundOnly,
      askBeforeForeground: state.askBeforeForeground,
    }
  }
  return {}
}
