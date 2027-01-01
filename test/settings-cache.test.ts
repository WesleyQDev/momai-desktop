import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const runs = require('../desktop/runs.ts') as {
  defaultSettings: () => Record<string, unknown>
  normalizeSettings: (input: unknown) => Record<string, any>
  loadSettings: (momai: unknown) => Promise<Record<string, any>>
  saveSettings: (momai: unknown, patch: Record<string, unknown>) => Promise<Record<string, any>>
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('normalizeSettings safe defaults', () => {
  it('defaults foreground approval off and guards null/ambiguous values', () => {
    const defaults = runs.defaultSettings()
    expect(defaults.askBeforeForeground).toBe(false)
    expect(defaults.backgroundOnly).toBe(false)
    expect(defaults.allowedApps).toEqual([])

    const normalized = runs.normalizeSettings({
      allowedApps: null,
      recordVisuals: null,
      maxSteps: null,
      maxRunMinutes: '',
      safeStop: null,
      backgroundOnly: null,
      askBeforeForeground: null,
    })
    expect(normalized.allowedApps).toEqual([])
    expect(normalized.recordVisuals).toBe(true)
    expect(normalized.maxSteps).toBe(50)
    expect(normalized.maxRunMinutes).toBe(10)
    expect(normalized.safeStop).toBe(true)
    expect(normalized.backgroundOnly).toBe(false)
    expect(normalized.askBeforeForeground).toBe(false)
  })

  it('accepts stringified host booleans and explicit opt-outs', () => {
    const normalized = runs.normalizeSettings({
      recordVisuals: 'False',
      safeStop: 'True',
      backgroundOnly: 'True',
      askBeforeForeground: 'False',
      allowedApps: ['  notepad ', '', null, 'chrome'],
    })
    expect(normalized.recordVisuals).toBe(false)
    expect(normalized.safeStop).toBe(true)
    expect(normalized.backgroundOnly).toBe(true)
    expect(normalized.askBeforeForeground).toBe(false)
    expect(normalized.allowedApps).toEqual(['notepad', 'chrome'])
  })
})

describe('settings cache and storage failures', () => {
  it('shares one in-flight load for concurrent first calls', async () => {
    const gate = deferred<unknown>()
    let gets = 0
    const momai = {
      storage: {
        get: async () => {
          gets += 1
          return gate.promise
        },
        set: async () => {},
      },
    }
    const first = runs.loadSettings(momai)
    const second = runs.loadSettings(momai)
    expect(gets).toBe(1)
    gate.resolve({ allowedApps: ['notepad'], askBeforeForeground: false })
    const [a, b] = await Promise.all([first, second])
    expect(a).toEqual(b)
    expect(a.allowedApps).toEqual(['notepad'])
    expect(a.askBeforeForeground).toBe(false)
    await runs.loadSettings(momai)
    expect(gets).toBe(1)
  })

  it('does not cache a failed load and retries on the next call', async () => {
    let gets = 0
    const momai = {
      storage: {
        get: async () => {
          gets += 1
          if (gets === 1) throw new Error('storage timeout')
          return { askBeforeForeground: false, allowedApps: ['notepad'] }
        },
        set: async () => {},
      },
    }
    const fallback = await runs.loadSettings(momai)
    expect(fallback.askBeforeForeground).toBe(false)
    expect(fallback.allowedApps).toEqual([])
    const retried = await runs.loadSettings(momai)
    expect(gets).toBe(2)
    expect(retried.askBeforeForeground).toBe(false)
    expect(retried.allowedApps).toEqual(['notepad'])
  })

  it('saveSettings propagates read/write failures and keeps the cache clean', async () => {
    let failRead = true
    let failWrite = true
    let sets = 0
    const momai = {
      storage: {
        get: async () => {
          if (failRead) throw new Error('read down')
          return { allowedApps: ['notepad'], askBeforeForeground: true, safeStop: true }
        },
        set: async () => {
          sets += 1
          if (failWrite) throw new Error('write down')
        },
      },
    }
    await expect(runs.saveSettings(momai, { safeStop: false })).rejects.toThrow(/read down/)
    expect(sets).toBe(0)

    failRead = false
    await expect(runs.saveSettings(momai, { safeStop: false })).rejects.toThrow(/write down/)
    expect(sets).toBe(1)
    const loaded = await runs.loadSettings(momai)
    expect(loaded.safeStop).toBe(true)
    expect(loaded.allowedApps).toEqual(['notepad'])

    failWrite = false
    const saved = await runs.saveSettings(momai, { safeStop: false, backgroundOnly: true })
    expect(saved.safeStop).toBe(false)
    expect(saved.backgroundOnly).toBe(true)
    expect(saved.allowedApps).toEqual(['notepad'])
    expect(sets).toBe(2)
  })

  it('guards null patch fields and rejects out-of-range numeric fields', async () => {
    const momai = {
      storage: {
        get: async () => ({ allowedApps: ['notepad'], safeStop: true, askBeforeForeground: true, maxSteps: 30 }),
        set: async () => {},
      },
    }
    const kept = await runs.saveSettings(momai, {
      allowedApps: null,
      safeStop: null,
      askBeforeForeground: null,
      recordVisuals: null,
      maxSteps: null,
    })
    expect(kept.allowedApps).toEqual(['notepad'])
    expect(kept.safeStop).toBe(true)
    expect(kept.askBeforeForeground).toBe(true)
    expect(kept.recordVisuals).toBe(true)
    expect(kept.maxSteps).toBe(30)

    await expect(runs.saveSettings(momai, { maxSteps: 0 })).rejects.toThrow(/maxSteps/)
    await expect(runs.saveSettings(momai, { maxSteps: 101 })).rejects.toThrow(/maxSteps/)
    await expect(runs.saveSettings(momai, { maxRunMinutes: -1 })).rejects.toThrow(/maxRunMinutes/)
    await expect(runs.saveSettings(momai, { maxSteps: 12.5 })).rejects.toThrow(/maxSteps/)
  })
})
