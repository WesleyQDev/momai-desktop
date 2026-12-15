/**
 * i18n table parity (UI-08/UI-17): all six embedded locales carry exactly
 * the same keys, dead keys are gone, the new accessibility/i18n keys exist
 * everywhere, and interpolation/plural helpers behave.
 */
import { describe, expect, it } from 'vitest'
import { STRINGS, SUPPORTED_LOCALES, stepsLabel, translate } from '../src/hooks/useI18n'

const DEAD_KEYS = [
  'run.live',
  'run.viewSteps',
  'run.status',
  'run.objective',
  'run.timeline',
  'card.openReplay',
  'controls.title',
]

const REQUIRED_KEYS = [
  'common.loading',
  'common.loadError',
  'common.retry',
  'run.step',
  'run.steps',
  'run.pending',
  'run.statusUnknown',
  'run.stepsTruncated',
  'history.filter.stopped',
  'replay.previous',
  'replay.next',
  'replay.frame',
  'image.label',
  'image.close',
  'image.open',
  'controls.saveError',
]

describe('i18n tables', () => {
  it('ships exactly the six embedded locales', () => {
    expect(SUPPORTED_LOCALES).toEqual(['pt-BR', 'en-US', 'es', 'fr', 'de', 'it'])
  })

  it('keeps identical key sets across locales', () => {
    const reference = Object.keys(STRINGS['en-US']).sort()
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(STRINGS[locale]).sort(), locale).toEqual(reference)
    }
  })

  it('has no dead keys and has every key the UI now dereferences', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const table = STRINGS[locale] as Record<string, string>
      for (const dead of DEAD_KEYS) expect(table[dead], `${locale}:${dead}`).toBeUndefined()
      for (const key of REQUIRED_KEYS) {
        expect(typeof table[key], `${locale}:${key}`).toBe('string')
        expect(table[key].length, `${locale}:${key}`).toBeGreaterThan(0)
      }
    }
  })

  it('interpolates params and falls back en-US then pt-BR then key', () => {
    expect(translate('pt-BR', 'run.stepsTruncated', { shown: 30, total: 42 })).toBe(
      'Mostrando os últimos 30 de 42 passos'
    )
    expect(translate('xx', 'run.steps')).toBe('steps')
    expect(translate('en-US', 'no.such.key')).toBe('no.such.key')
  })

  it('uses singular for one step and plural otherwise', () => {
    const t = (key: string) => translate('en-US', key)
    expect(stepsLabel(1, t)).toBe('1 step')
    expect(stepsLabel(0, t)).toBe('0 steps')
    expect(stepsLabel(7, t)).toBe('7 steps')
    const tPt = (key: string) => translate('pt-BR', key)
    expect(stepsLabel(1, tPt)).toBe('1 passo')
    expect(stepsLabel(2, tPt)).toBe('2 passos')
  })
})
