import { describe, it, expect } from 'vitest'
import {
  buildSettingsPatch,
  formStateFromSettings,
  initialFormState,
  isValidIntegerInRange,
  parseAllowlist,
  validateControls,
} from '../src/components/desktopControlsModel'

describe('settings controls model', () => {
  it('fills form defaults with safe foreground approval on and null-safe settings', () => {
    const defaults = formStateFromSettings(null)
    expect(defaults.backgroundOnly).toBe(false)
    expect(defaults.askBeforeForeground).toBe(false)
    expect(defaults.maxSteps).toBe('50')
    expect(defaults.maxMinutes).toBe('10')

    const loaded = formStateFromSettings({
      allowedApps: ['notepad', 'chrome'],
      recordVisuals: false,
      safeStop: true,
      backgroundOnly: true,
      askBeforeForeground: false,
      maxSteps: 20,
      maxRunMinutes: 0,
    })
    expect(loaded).toMatchObject({
      allowlist: 'notepad, chrome',
      visuals: false,
      safeStop: true,
      backgroundOnly: true,
      askBeforeForeground: false,
      maxSteps: '20',
      maxMinutes: '0',
    })
  })

  it('validates limits in JS instead of coercing invalid values', () => {
    expect(isValidIntegerInRange('1', 1, 100)).toBe(true)
    expect(isValidIntegerInRange('100', 1, 100)).toBe(true)
    expect(isValidIntegerInRange('0', 1, 100)).toBe(false)
    expect(isValidIntegerInRange('101', 1, 100)).toBe(false)
    expect(isValidIntegerInRange('-1', 0, 120)).toBe(false)
    expect(isValidIntegerInRange('', 0, 120)).toBe(false)
    expect(isValidIntegerInRange('2.5', 0, 120)).toBe(false)
    expect(isValidIntegerInRange('abc', 0, 120)).toBe(false)

    const state = initialFormState()
    expect(validateControls('limits', state)).toEqual({
      valid: true,
      maxStepsInvalid: false,
      maxMinutesInvalid: false,
    })
    expect(validateControls('limits', { ...state, maxSteps: '0' }).maxStepsInvalid).toBe(true)
    expect(validateControls('limits', { ...state, maxMinutes: '' }).maxMinutesInvalid).toBe(true)
    expect(validateControls('apps', { ...state, maxSteps: '0' }).valid).toBe(true)
  })

  it('sends only the current section fields so other settings are preserved', () => {
    const state = initialFormState()
    expect(
      buildSettingsPatch('limits', { ...state, maxSteps: '25', maxMinutes: '0' })
    ).toEqual({ maxSteps: 25, maxRunMinutes: 0 })
    expect(
      buildSettingsPatch('apps', { ...state, allowlist: 'notepad, , chrome' })
    ).toEqual({ allowedApps: ['notepad', 'chrome'] })
    expect(
      buildSettingsPatch('safety', {
        ...state,
        visuals: false,
        safeStop: false,
        backgroundOnly: true,
        askBeforeForeground: false,
      })
    ).toEqual({
      recordVisuals: false,
      safeStop: false,
      backgroundOnly: true,
      askBeforeForeground: false,
    })
    expect(parseAllowlist(' a, b ,')).toEqual(['a', 'b'])
  })
})
