import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as {
  __internals: {
    pickSnapshotHwnd: (scope: unknown, explicitHwnd: unknown, boundHwnd: unknown) => number
    resolveStaleBinding: (appName: unknown, windows: unknown) => number
    isForegroundConsent: (value: unknown) => boolean
    formatOpenWindowsHint: (windows: unknown, currentHwnd: number, maxItems?: number) => string
    buildFindMissInstruction: (query: unknown, truncated: unknown, nodes?: unknown, snapshotId?: unknown) => string
  }
}

const { pickSnapshotHwnd, resolveStaleBinding, isForegroundConsent, formatOpenWindowsHint, buildFindMissInstruction } = runtime.__internals

describe('pickSnapshotHwnd', () => {
  it('reads the bound task window instead of the foreground by default', () => {
    expect(pickSnapshotHwnd('active', 0, 12345)).toBe(12345)
  })

  it('keeps an explicit apps scope above the binding', () => {
    expect(pickSnapshotHwnd('active', 111, 12345)).toBe(111)
  })

  it('falls back to the foreground without a binding', () => {
    expect(pickSnapshotHwnd('active', 0, 0)).toBe(0)
    expect(pickSnapshotHwnd('active', 0, null)).toBe(0)
  })

  it('ignores handles on a desktop-wide read', () => {
    expect(pickSnapshotHwnd('desktop', 111, 12345)).toBe(0)
  })

  it('normalizes unusable handles to foreground', () => {
    expect(pickSnapshotHwnd('active', -5, 'abc')).toBe(0)
  })
})

describe('resolveStaleBinding', () => {
  const windows = [
    { hwnd: 777, title: 'notes.txt - Notepad', app: 'notepad' },
    { hwnd: 888, title: 'Planilha - Excel', app: 'EXCEL' },
  ]

  it('re-finds the same app under a new handle', () => {
    expect(resolveStaleBinding('EXCEL', windows)).toBe(888)
    expect(resolveStaleBinding('excel', windows)).toBe(888)
  })

  it('returns foreground (0) when the app is gone or unknown', () => {
    expect(resolveStaleBinding('WinWord', windows)).toBe(0)
    expect(resolveStaleBinding('', windows)).toBe(0)
    expect(resolveStaleBinding(null, windows)).toBe(0)
    expect(resolveStaleBinding('EXCEL', [])).toBe(0)
  })
})

describe('isForegroundConsent', () => {
  it('accepts boolean true', () => {
    expect(isForegroundConsent(true)).toBe(true)
    expect(isForegroundConsent(false)).toBe(false)
  })

  it('tolerates stringified booleans from hosts', () => {
    expect(isForegroundConsent('True')).toBe(true)
    expect(isForegroundConsent('true')).toBe(true)
    expect(isForegroundConsent(' TRUE ')).toBe(true)
    expect(isForegroundConsent('false')).toBe(false)
    expect(isForegroundConsent('yes')).toBe(false)
  })

  it('rejects anything else', () => {
    expect(isForegroundConsent(undefined)).toBe(false)
    expect(isForegroundConsent(null)).toBe(false)
    expect(isForegroundConsent(0)).toBe(false)
    expect(isForegroundConsent(1)).toBe(true)
  })
})

describe('formatOpenWindowsHint', () => {
  it('lists other open windows excluding the current handle and duplicates', () => {
    const hint = formatOpenWindowsHint([
      { hwnd: 10, app: 'app-a', title: 'Current Window' },
      { hwnd: 20, app: 'browser-x', title: 'Tab 1' },
      { hwnd: 20, app: 'browser-x', title: 'Tab 1 duplicate' },
      { hwnd: 30, app: 'browser-x', title: 'Second Window' },
    ], 10)
    expect(hint).toContain('apps:["<app>"]')
    expect(hint).not.toContain('Current Window')
    expect(hint).toContain('- browser-x: "Tab 1"')
    expect(hint).toContain('- browser-x: "Second Window"')
  })

  it('returns empty string when no other windows exist', () => {
    expect(formatOpenWindowsHint([{ hwnd: 10, app: 'app-a', title: 'Only' }], 10)).toBe('')
    expect(formatOpenWindowsHint([], 10)).toBe('')
  })
})

describe('buildFindMissInstruction', () => {
  it('surfaces available input controls from the current snapshot on a text miss', () => {
    const msg = buildFindMissInstruction(
      'digite',
      false,
      [
        { ref: 10, control: 'Button', name: 'OK', rect: { x: 0, y: 0, w: 40, h: 20 } },
        { ref: 42, control: 'Edit', name: 'Insira um comando para o Gemini', rect: { x: 10, y: 20, w: 300, h: 24 } },
      ],
      'snap-123'
    )
    expect(msg).toContain('snap-123')
    expect(msg).toContain('[42]')
    expect(msg).toContain('Insira um comando para o Gemini')
    expect(msg).toContain('instead of taking another snapshot')
  })

  it('keeps the compact fallback when no input controls exist', () => {
    const msg = buildFindMissInstruction('missing', false, [], 'snap-123')
    expect(msg).toContain('No element matching "missing"')
    expect(msg).toContain('Take a new desktop_snapshot once')
  })
})
