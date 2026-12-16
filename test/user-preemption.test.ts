import { describe, it, expect, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as any
const provider = require('../uia/provider.ts') as any
const runs = require('../desktop/runs.ts') as any
const internals = runtime.__internals

function makeMomai(initialSettings: Record<string, unknown> | null = null) {
  const store = new Map<string, unknown>()
  if (initialSettings) store.set('desktop-settings', initialSettings)
  const events: Array<{ type: string; data: unknown }> = []
  const logs: string[] = []
  return {
    storage: {
      get: async (key: string) => (store.has(key) ? store.get(key) : null),
      set: async (key: string, value: unknown) => { store.set(key, value) },
    },
    sendEvent: async (type: string, data: unknown) => { events.push({ type, data }) },
    log: (msg: unknown) => { logs.push(String(msg)) },
    _store: store,
    _events: events,
    _logs: logs,
  }
}

async function configure(momai: any, overrides: Record<string, unknown> = {}) {
  const settings = {
    allowedApps: [],
    recordVisuals: false,
    maxSteps: 50,
    maxRunMinutes: 10,
    safeStop: true,
    backgroundOnly: false,
    askBeforeForeground: false,
    ...overrides,
  }
  await runs.saveSettings(momai, settings)
  return settings
}

function node(name: string, control = 'Button', extra: Record<string, unknown> = {}) {
  return {
    control,
    name,
    automationId: '',
    rect: { x: 10, y: 10, w: 60, h: 20 },
    enabled: true,
    depth: 1,
    path: [
      { control: 'Window', name: 'root', index: 0 },
      { control, name: name || control, index: 0 },
    ],
    patterns: {},
    ...extra,
  }
}

function tree(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    appName: 'notepad',
    windowTitle: 'notes.txt - Notepad',
    hwnd: 101,
    truncated: false,
    nodes: [node('Save'), node('Editor', 'Edit'), node('Close')],
    ...overrides,
  }
}

const providerOriginals: Record<string, unknown> = {}
function patchProvider(overrides: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(overrides)) {
    if (!(key in providerOriginals)) providerOriginals[key] = provider[key]
    provider[key] = value
  }
}

afterEach(() => {
  while (true) {
    const active = runs.latestActiveRun()
    if (!active) break
    runs.finishRun(active.id, 'done')
  }
  for (const [key, value] of Object.entries(providerOriginals)) {
    provider[key] = value
    delete providerOriginals[key]
  }
  if (typeof internals.resetRuntimeCachesForTests === 'function') internals.resetRuntimeCachesForTests()
})

describe('user preemption helpers', () => {
  it('classifies preemption errors and never refocuses after user takeover', () => {
    expect(internals.isUserPreemptionError('user_interrupted: focus moved')).toBe(true)
    expect(internals.isUserPreemptionError({ error: 'user_guard_unavailable: no hook' })).toBe(true)
    expect(internals.isUserPreemptionError('background_unavailable: needs foreground')).toBe(false)
    expect(internals.isUserTakeoverError('user_interrupted: stopped')).toBe(true)
    expect(internals.isUserTakeoverError('user_guard_unavailable: stopped')).toBe(false)
    expect(internals.shouldRefocusWindow(22, 'user_interrupted: target window lost the foreground')).toBe(false)
    expect(internals.shouldRefocusWindow(22, 'background_occluded: user moved')).toBe(true)
  })

  it('builds a stop instruction without inviting retries', () => {
    const msg = internals.buildUserTakeoverInstruction('Digitei em "Editor"')
    expect(msg).toContain('interrompida')
    expect(msg).toContain('assumiu o controle')
    expect(msg).toContain('Não continue')
    expect(msg).not.toContain('tente de novo agora')
    const unavailable = internals.buildUserGuardUnavailableInstruction('clique')
    expect(unavailable).toContain('recusada')
    expect(unavailable).toContain('nada foi digitado')
  })

  it('stamps input ticks only after successful foreground input actions', () => {
    const run: any = {}
    internals.recordAgentInputTick(run, { ok: true, delivery: 'foreground', method: 'sendkeys', lastInputTick: 500 })
    expect(run.lastInputTick).toBe(500)
    internals.recordAgentInputTick(run, { ok: true, delivery: 'background', method: 'value', lastInputTick: 700 })
    expect(run.lastInputTick).toBe(500)
    internals.recordAgentInputTick(run, { ok: true, delivery: 'foreground', method: 'focus', lastInputTick: 900 })
    expect(run.lastInputTick).toBe(500)
    internals.recordAgentInputTick(run, { ok: false, delivery: 'foreground', method: 'sendkeys', lastInputTick: 999 })
    expect(run.lastInputTick).toBe(500)
    expect(internals.preemptionPayloadFields(run)).toEqual({ expectedLastInputTick: 500 })
    expect(internals.preemptionPayloadFields({})).toEqual({})
  })
})

describe('user preemption at the tool boundary', () => {
  it('stops the run and does not retry when desktop_type is interrupted by user input', async () => {
    const momai = makeMomai()
    await configure(momai)
    let invoked = 0
    let refocus = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => tree(),
      invokeAction: async (payload: any) => {
        invoked++
        if (payload.action === 'focuswindow') refocus++
        return {
          ok: false,
          error: 'user_interrupted: focus moved to another element or tab',
          errorCode: 'user_interrupted',
          interrupted: true,
        }
      },
    })
    const snap = await runtime.execute({
      toolName: 'desktop_snapshot',
      args: {},
      content: '',
      momai,
    })
    expect(snap.instruction).toContain('App: notepad')
    const result = await runtime.execute({
      toolName: 'desktop_type',
      args: { ref: 2, text: 'hello' },
      content: '',
      momai,
    })
    expect(invoked).toBe(1)
    expect(refocus).toBe(0)
    expect(result.instruction).toContain('interrompida')
    expect(result.instruction).toContain('assumiu o controle')
    expect(runs.latestActiveRun()).toBeNull()
    const finished = momai._events.filter((e: any) => e.type === 'desktop_run_finished')
    expect((finished.at(-1)?.data as any)?.status).toBe('stopped')
  })

  it('passes the last agent input tick to the next action so between-call user input preempts', async () => {
    const momai = makeMomai()
    await configure(momai)
    const payloads: any[] = []
    let call = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => tree(),
      invokeAction: async (payload: any) => {
        payloads.push(payload)
        call++
        if (call === 1) {
          return {
            ok: true,
            name: 'Editor',
            appName: 'notepad',
            windowTitle: 'notes.txt - Notepad',
            hwnd: 101,
            delivery: 'foreground',
            method: 'sendkeys',
            lastInputTick: 12345,
            nodes: [node('Save'), node('Editor', 'Edit'), node('Close')],
          }
        }
        return {
          ok: false,
          error: 'user_interrupted: user input detected between actions',
          errorCode: 'user_interrupted',
          interrupted: true,
        }
      },
    })
    await runtime.execute({ toolName: 'desktop_snapshot', args: {}, content: '', momai })
    const first = await runtime.execute({ toolName: 'desktop_type', args: { ref: 2, text: 'a' }, content: '', momai })
    expect(first.instruction).toContain('done')
    const second = await runtime.execute({ toolName: 'desktop_type', args: { ref: 2, text: 'b' }, content: '', momai })
    expect(payloads[1].expectedLastInputTick).toBe(12345)
    expect(second.instruction).toContain('interrompida')
    expect(runs.latestActiveRun()).toBeNull()
  })

  it('desktop_act stops immediately on user preemption and skips remaining steps', async () => {
    const momai = makeMomai()
    await configure(momai)
    let actCalls = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => tree(),
      actOnTree: async () => {
        actCalls++
        return {
          ok: false,
          error: 'user_interrupted: user input detected during the action',
          errorCode: 'user_interrupted',
          interrupted: true,
        }
      },
    })
    const res = await internals.handleDesktopTool({
      toolName: 'desktop_act',
      args: {
        objective: 'type twice',
        steps: [
          { op: 'type', name: 'Editor', text: 'one' },
          { op: 'type', name: 'Editor', text: 'two' },
        ],
      },
      content: '',
      momai,
    })
    expect(actCalls).toBe(1)
    expect(res.instruction).toContain('TASK STOPPED')
    expect(res.instruction).toContain('assumiu o controle')
    expect((res.structuredResponse as any).data.status).toBe('stopped')
  })
})
