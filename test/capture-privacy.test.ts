import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as {
  __internals: {
    captureAllowlistDecision: (
      settings: unknown,
      input: { scope?: string; app?: string; activeApp?: string }
    ) => { allowed: boolean; warning?: string; error?: string }
    sanitizeScreenIndex: (value: unknown) => number | null
    resolveImagePath: (value: unknown, baseDir: string | null) => { ok: boolean; path?: string; error?: string }
  }
  execute: (payload: {
    toolName: string
    args?: Record<string, unknown>
    content?: string
    momai?: unknown
    threadId?: string
    context?: Record<string, unknown>
  }) => Promise<{ instruction?: string; structuredResponse?: any }>
}
const provider = require('../uia/provider.ts') as Record<string, any>
const nodeFs = require('node:fs')
const nodeOs = require('node:os')
const nodePath = require('node:path')

const { captureAllowlistDecision, sanitizeScreenIndex, resolveImagePath } = runtime.__internals

const methods = [
  'isSupported',
  'listWindows',
  'dumpTree',
  'captureWindowDataUrl',
  'captureDisplayDataUrl',
  'captureWindowToFile',
  'captureDisplayToFile',
  'listDisplays',
  'describeImage',
]

let originals: Record<string, any> = {}
let tempDir = ''

beforeEach(() => {
  originals = {}
  for (const name of methods) originals[name] = provider[name]
  tempDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'momai-capture-test-'))
  provider.isSupported = () => true
})

afterEach(() => {
  for (const name of methods) provider[name] = originals[name]
  delete process.env.MOMAI_EXTENSION_STORAGE_DIR
  if (tempDir) {
    try {
      nodeFs.rmSync(tempDir, { recursive: true, force: true })
    } catch {
      /* best effort */
    }
  }
})

function settingsMomai(settings: Record<string, unknown>) {
  return {
    log: () => {},
    storage: {
      get: async () => settings,
      set: async () => {},
    },
  }
}

describe('capture allowlist policy', () => {
  it('leaves captures unrestricted with an empty allowlist', () => {
    expect(captureAllowlistDecision({ allowedApps: [] }, { scope: 'window', app: 'Chrome' })).toEqual({
      allowed: true,
      warning: '',
    })
    expect(captureAllowlistDecision({ allowedApps: [] }, { scope: 'display' })).toEqual({
      allowed: true,
      warning: '',
    })
  })

  it('checks the target app for window captures', () => {
    const settings = { allowedApps: ['Notepad'] }
    expect(captureAllowlistDecision(settings, { scope: 'window', app: 'notepad' }).allowed).toBe(true)
    const blocked = captureAllowlistDecision(settings, { scope: 'window', app: 'Chrome' })
    expect(blocked.allowed).toBe(false)
    expect(blocked.error).toContain('Chrome')
    expect(captureAllowlistDecision(settings, { scope: 'window' }).allowed).toBe(false)
  })

  it('fails closed for display captures when the active app is blocked or unknown', () => {
    const settings = { allowedApps: ['Notepad'] }
    expect(captureAllowlistDecision(settings, { scope: 'display', activeApp: 'Chrome' }).allowed).toBe(false)
    expect(captureAllowlistDecision(settings, { scope: 'display' }).allowed).toBe(false)
    const allowed = captureAllowlistDecision(settings, { scope: 'display', activeApp: 'Notepad' })
    expect(allowed.allowed).toBe(true)
    expect(allowed.warning).toMatch(/every visible window/i)
  })

  it('sanitizes the screen index instead of forwarding raw input', () => {
    expect(sanitizeScreenIndex(0)).toBe(0)
    expect(sanitizeScreenIndex('2')).toBe(2)
    expect(sanitizeScreenIndex(1.9)).toBe(1)
    expect(sanitizeScreenIndex(undefined)).toBeNull()
    expect(sanitizeScreenIndex(null)).toBeNull()
    expect(sanitizeScreenIndex('')).toBeNull()
    expect(sanitizeScreenIndex('abc')).toBeNull()
    expect(sanitizeScreenIndex(-1)).toBeNull()
  })
})

describe('desktop_describe / desktop_screenshot allowlist enforcement', () => {
  it('refuses a blocked window description before capturing or calling vision', async () => {
    let captured = 0
    let described = 0
    provider.listWindows = async () => ({
      ok: true,
      windows: [{ hwnd: 123, title: 'Chrome - Example', app: 'Chrome' }],
    })
    provider.captureWindowDataUrl = async () => {
      captured += 1
      return { ok: true, dataUrl: 'data:image/jpeg;base64,AA' }
    }
    provider.describeImage = async () => {
      described += 1
      return { ok: true, text: 'secret page' }
    }
    const result = await runtime.execute({
      toolName: 'desktop_describe',
      args: { app: 'Chrome' },
      content: '',
      momai: settingsMomai({ allowedApps: ['notepad'] }),
    })
    expect(captured).toBe(0)
    expect(described).toBe(0)
    expect(String(result.instruction)).toContain('not in the allowed list')
  })

  it('refuses a display description when the active app is blocked', async () => {
    let captured = 0
    provider.dumpTree = async () => ({ ok: true, appName: 'Chrome' })
    provider.captureDisplayDataUrl = async () => {
      captured += 1
      return { ok: true, dataUrl: 'data:image/jpeg;base64,AA', display: 0 }
    }
    const result = await runtime.execute({
      toolName: 'desktop_describe',
      args: {},
      content: '',
      momai: settingsMomai({ allowedApps: ['notepad'] }),
    })
    expect(captured).toBe(0)
    expect(String(result.instruction)).toContain('not in the allowed list')
  })

  it('allows an allowed display description, sanitizes screen and warns about visible windows', async () => {
    const calls: Array<{ screen: unknown; opts: unknown }> = []
    let described = 0
    provider.dumpTree = async () => ({ ok: true, appName: 'notepad' })
    provider.captureDisplayDataUrl = async (screen: unknown, opts: unknown) => {
      calls.push({ screen, opts })
      return { ok: true, dataUrl: 'data:image/jpeg;base64,AA', display: 1 }
    }
    provider.describeImage = async () => {
      described += 1
      return { ok: true, text: 'a document' }
    }
    const result = await runtime.execute({
      toolName: 'desktop_describe',
      args: { screen: '-3' },
      content: '',
      momai: settingsMomai({ allowedApps: ['notepad'] }),
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].screen).toBeUndefined()
    expect(described).toBe(0)
    expect((result as any).frames).toEqual([{ dataUrl: 'data:image/jpeg;base64,AA', caption: expect.any(String) }])
    expect(String(result.instruction)).toMatch(/every visible window/i)
  })

  it('refuses a blocked window screenshot before writing any file', async () => {
    let captured = 0
    process.env.MOMAI_EXTENSION_STORAGE_DIR = tempDir
    provider.listWindows = async () => ({
      ok: true,
      windows: [{ hwnd: 123, title: 'Chrome - Example', app: 'Chrome' }],
    })
    provider.captureWindowToFile = async () => {
      captured += 1
      return { ok: true, path: 'x.jpg' }
    }
    const result = await runtime.execute({
      toolName: 'desktop_screenshot',
      args: { scope: 'window', app: 'Chrome' },
      content: '',
      momai: settingsMomai({ allowedApps: ['notepad'] }),
    })
    expect(captured).toBe(0)
    expect(String(result.instruction)).toContain('not in the allowed list')
  })

  it('refuses a display screenshot when the active app is blocked', async () => {
    let captured = 0
    process.env.MOMAI_EXTENSION_STORAGE_DIR = tempDir
    provider.dumpTree = async () => ({ ok: true, appName: 'Chrome' })
    provider.captureDisplayToFile = async () => {
      captured += 1
      return { ok: true, path: 'x.jpg', display: 0 }
    }
    const result = await runtime.execute({
      toolName: 'desktop_screenshot',
      args: { scope: 'display' },
      content: '',
      momai: settingsMomai({ allowedApps: ['notepad'] }),
    })
    expect(captured).toBe(0)
    expect(String(result.instruction)).toContain('not in the allowed list')
  })

  it('omits an invalid screen index, passes a sanitized one and warns on allowed display captures', async () => {
    const calls: Array<{ opts: Record<string, unknown> }> = []
    process.env.MOMAI_EXTENSION_STORAGE_DIR = tempDir
    provider.dumpTree = async () => ({ ok: true, appName: 'notepad' })
    provider.captureDisplayToFile = async (_out: string, opts: Record<string, unknown>) => {
      calls.push({ opts })
      return { ok: true, path: 'x.jpg', display: 0 }
    }
    const invalid = await runtime.execute({
      toolName: 'desktop_screenshot',
      args: { scope: 'display', screen: 'abc' },
      content: '',
      momai: settingsMomai({ allowedApps: ['notepad'] }),
    })
    const invalidPayload = JSON.parse(String(invalid.instruction))
    expect(invalidPayload.ok).toBe(true)
    expect(invalidPayload.warning).toMatch(/every visible window/i)
    expect(calls[0].opts).not.toHaveProperty('screen')

    const explicit = await runtime.execute({
      toolName: 'desktop_screenshot',
      args: { scope: 'display', screen: '1' },
      content: '',
      momai: settingsMomai({ allowedApps: ['notepad'] }),
    })
    expect(JSON.parse(String(explicit.instruction)).ok).toBe(true)
    expect(calls[1].opts.screen).toBe(1)
  })
})

describe('desktop_show_image hardening', () => {
  it('reports paths dropped past the per-call limit', async () => {
    const paths = Array.from({ length: 8 }, (_, i) => `missing-${i}.png`)
    const result = await runtime.execute({
      toolName: 'desktop_show_image',
      args: { paths },
      content: '',
      momai: settingsMomai({ allowedApps: [] }),
    })
    const payload = JSON.parse(String(result.instruction))
    expect(payload.ok).toBe(false)
    expect(payload.missing).toHaveLength(6)
    expect(payload.dropped).toEqual(['missing-6.png', 'missing-7.png'])
    expect(payload.truncated).toBe(true)
  })

  it('reads capture images asynchronously and still accepts valid absolute image files', async () => {
    process.env.MOMAI_EXTENSION_STORAGE_DIR = tempDir
    const captures = nodePath.join(tempDir, 'captures')
    nodeFs.mkdirSync(captures, { recursive: true })
    nodeFs.writeFileSync(nodePath.join(captures, 'tiny.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const outside = nodePath.join(tempDir, 'outside.png')
    nodeFs.writeFileSync(outside, Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const byName = await runtime.execute({
      toolName: 'desktop_show_image',
      args: { paths: ['tiny.png'] },
      content: '',
      momai: settingsMomai({ allowedApps: [] }),
    })
    expect(byName.structuredResponse?.type).toBe('momai-desktop-image')
    expect(byName.structuredResponse?.data?.images).toHaveLength(1)
    const byNamePayload = JSON.parse(String(byName.instruction))
    expect(byNamePayload.ok).toBe(true)
    expect(byNamePayload.dropped).toEqual([])
    expect(byNamePayload.truncated).toBe(false)

    const byPath = await runtime.execute({
      toolName: 'desktop_show_image',
      args: { paths: [outside] },
      content: '',
      momai: settingsMomai({ allowedApps: [] }),
    })
    expect(byPath.structuredResponse?.type).toBe('momai-desktop-image')

    const nonImage = resolveImagePath(nodePath.join(tempDir, 'notes.txt'), captures)
    expect(nonImage.ok).toBe(false)
  })
})
