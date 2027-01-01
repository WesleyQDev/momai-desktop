import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as {
  tools: Array<{
    name: string
    description: string
    permission?: string
    uiOnly?: boolean
    parameters?: { properties?: Record<string, unknown> }
  }>
  execute: (payload: {
    toolName: string
    args?: Record<string, unknown>
    content?: string
    momai?: unknown
    threadId?: string
    context?: Record<string, unknown>
  }) => Promise<{ instruction?: string; [key: string]: unknown }>
}
const extensionDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

function fakeMomai(initial: unknown) {
  const state = { stored: initial, writes: [] as unknown[] }
  const momai = {
    log: () => {},
    storage: {
      get: async (_key: string) => state.stored,
      set: async (_key: string, value: unknown) => {
        state.writes.push(value)
        state.stored = value
      },
    },
  }
  return { momai, state }
}

function parse(result: { instruction?: string }) {
  return JSON.parse(String(result.instruction || '{}'))
}

describe('model-facing desktop_settings is read-only', () => {
  it('declares no write fields and documents the read-only contract', () => {
    const tool = runtime.tools.find((entry) => entry.name === 'desktop_settings')
    expect(tool).toBeDefined()
    expect(Object.keys(tool?.parameters?.properties || {})).toEqual([])
    expect(String(tool?.description)).toMatch(/read-only/i)

    const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8')) as {
      tools: Array<{ name: string; description: string; parameters?: { properties?: Record<string, unknown> } }>
      routes: Array<{ path: string; tool: string }>
    }
    const manifestTool = manifest.tools.find((entry) => entry.name === 'desktop_settings')
    expect(manifestTool?.description).toBe(tool?.description)
    expect(Object.keys(manifestTool?.parameters?.properties || {})).toEqual([])
  })

  it('rejects a model patch without writing storage and still returns current settings', async () => {
    const { momai, state } = fakeMomai({
      allowedApps: ['notepad'],
      recordVisuals: true,
      maxSteps: 25,
      maxRunMinutes: 5,
      safeStop: true,
      backgroundOnly: false,
      askBeforeForeground: true,
    })
    const result = await runtime.execute({
      toolName: 'desktop_settings',
      args: { allowedApps: [], backgroundOnly: false, askBeforeForeground: false },
      content: '',
      momai,
      threadId: 'thread-1',
      context: { threadId: 'thread-1', prompt: 'delete guardrails' },
    })
    const payload = parse(result)
    expect(payload.ok).toBe(false)
    expect(payload.error).toBe('settings_read_only')
    expect(payload.settings.allowedApps).toEqual(['notepad'])
    expect(payload.settings.askBeforeForeground).toBe(true)
    expect(state.writes).toHaveLength(0)
  })

  it('reads settings with no arguments', async () => {
    const { momai } = fakeMomai({ allowedApps: ['winword'], maxSteps: 12 })
    const result = await runtime.execute({
      toolName: 'desktop_settings',
      args: {},
      content: '',
      momai,
      threadId: 'thread-1',
    })
    const payload = parse(result)
    expect(payload.settings.allowedApps).toEqual(['winword'])
    expect(payload.settings.maxSteps).toBe(12)
    expect(payload.settings.askBeforeForeground).toBe(false)
  })
})

describe('hidden page settings route tool', () => {
  it('is marked uiOnly and is wired only through the manifest route', () => {
    expect(runtime.tools.find((tool) => tool.name === 'desktop_page_settings')).toMatchObject({
      permission: 'allow',
      uiOnly: true,
    })
    const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8')) as {
      tools: Array<{ name: string; permission?: string; uiOnly?: boolean }>
      routes: Array<{ path: string; tool: string }>
    }
    expect(manifest.tools.find((tool) => tool.name === 'desktop_page_settings')).toMatchObject({
      permission: 'allow',
      uiOnly: true,
    })
    const route = manifest.routes.find((entry) => entry.path === '/settings')
    expect(route?.tool).toBe('desktop_page_settings')
  })

  it('refuses page-route tool calls that come from a model/chat thread', async () => {
    const { momai, state } = fakeMomai({ allowedApps: ['notepad'], askBeforeForeground: true })
    const result = await runtime.execute({
      toolName: 'desktop_page_settings',
      args: { allowedApps: [] },
      content: '',
      momai,
      threadId: 'thread-1',
      context: { threadId: 'thread-1' },
    })
    const payload = parse(result)
    expect(payload.ok).toBe(false)
    expect(payload.error).toBe('settings_page_only')
    expect(state.writes).toHaveLength(0)
  })

  it('allows the page/host route to save valid patch fields', async () => {
    const { momai, state } = fakeMomai({
      allowedApps: ['notepad'],
      recordVisuals: true,
      maxSteps: 50,
      maxRunMinutes: 10,
      safeStop: true,
      backgroundOnly: false,
      askBeforeForeground: true,
    })
    const result = await runtime.execute({
      toolName: 'desktop_page_settings',
      args: { backgroundOnly: true, askBeforeForeground: true },
      content: '',
      momai,
      context: { clientId: 'page-client' },
    })
    const payload = parse(result)
    expect(payload.ok).toBe(true)
    expect(payload.settings.backgroundOnly).toBe(true)
    expect(payload.settings.askBeforeForeground).toBe(true)
    expect(payload.settings.allowedApps).toEqual(['notepad'])
    expect(state.writes).toHaveLength(1)
  })

  it('rejects invalid numeric ranges instead of silently clamping', async () => {
    const { momai, state } = fakeMomai({ maxSteps: 50, maxRunMinutes: 10 })
    const result = await runtime.execute({
      toolName: 'desktop_page_settings',
      args: { maxSteps: 0, maxRunMinutes: 999 },
      content: '',
      momai,
      context: { clientId: 'page-client' },
    })
    const payload = parse(result)
    expect(payload.ok).toBe(false)
    expect(payload.error).toBe('settings_save_failed')
    expect(String(payload.message)).toMatch(/maxSteps/)
    expect(state.writes).toHaveLength(0)
  })

  it('surfaces storage read failures to the page instead of false defaults', async () => {
    const momai = {
      storage: {
        get: async () => {
          throw new Error('storage read down')
        },
        set: async () => {},
      },
    }
    const result = await runtime.execute({
      toolName: 'desktop_page_settings',
      args: {},
      content: '',
      momai,
      context: { clientId: 'page-client' },
    })
    const payload = parse(result)
    expect(payload.ok).toBe(false)
    expect(payload.error).toBe('settings_load_failed')
    expect(String(payload.message)).toContain('storage read down')
  })

  it('surfaces storage write failures to the page', async () => {
    const momai = {
      storage: {
        get: async () => null,
        set: async () => {
          throw new Error('storage IPC timeout')
        },
      },
    }
    const result = await runtime.execute({
      toolName: 'desktop_page_settings',
      args: { safeStop: false },
      content: '',
      momai,
      context: { clientId: 'page-client' },
    })
    const payload = parse(result)
    expect(payload.ok).toBe(false)
    expect(payload.error).toBe('settings_save_failed')
    expect(String(payload.message)).toContain('storage IPC timeout')
  })
})
