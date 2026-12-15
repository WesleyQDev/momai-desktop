import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as {
  execute: (input: {
    toolName?: string
    args?: Record<string, unknown>
    content?: string
    momai?: unknown
  }) => Promise<any>
  __internals: {
    setUiaProvider: (provider: unknown) => void
    handleDesktopTool: (input: {
      toolName: string
      args?: Record<string, unknown>
      content?: string
      momai?: unknown
    }) => Promise<any>
  }
}
const runs = require('../desktop/runs.ts') as {
  createRun: (objective?: string) => any
  getRun: (id: string) => any
  latestActiveRun: () => any
  listRuns: (limit?: number) => Array<{ id: string }>
  finishRun: (id: string, status: string) => any
  saveSettings: (momai: unknown, patch: Record<string, unknown>) => Promise<any>
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function makeMomai() {
  let stored: any = {}
  const events: Array<{ type: string; data: any }> = []
  return {
    log: () => {},
    debug: () => {},
    sendEvent: async (type: string, data: any) => {
      events.push({ type, data })
    },
    storage: {
      get: async (key: string) => (key === 'desktop-settings' ? stored : null),
      set: async (key: string, value: any) => {
        if (key === 'desktop-settings') stored = value
      },
    },
    events,
  }
}

async function setSettings(momai: unknown, patch: Record<string, unknown> = {}) {
  return runs.saveSettings(momai, {
    allowedApps: [],
    recordVisuals: false,
    maxSteps: 50,
    maxRunMinutes: 10,
    safeStop: true,
    backgroundOnly: false,
    askBeforeForeground: false,
    ...patch,
  })
}

function finishActiveRuns() {
  for (const summary of runs.listRuns(30)) {
    const run = runs.getRun(summary.id)
    if (run && run.status === 'active') runs.finishRun(run.id, 'stopped')
  }
}

function makeTree(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    appName: 'Notepad',
    windowTitle: 'Test',
    hwnd: 123,
    nodes: [
      { control: 'Button', name: 'Salvar', rect: { x: 1, y: 1, w: 10, h: 10 }, depth: 1, path: [0], patterns: {} },
      { control: 'Button', name: 'Fechar', rect: { x: 20, y: 1, w: 10, h: 10 }, depth: 1, path: [1], patterns: {} },
      { control: 'Edit', name: 'Campo', rect: { x: 1, y: 20, w: 100, h: 20 }, depth: 1, path: [2], patterns: {} },
    ],
    ...overrides,
  }
}

function makeProvider(handlers: Record<string, (...args: any[]) => any> = {}) {
  const calls = { actOnTree: [] as any[], invokeAction: [] as any[], dumpTree: [] as any[], listWindows: 0 }
  const provider = {
    isSupported: () => true,
    dumpTree: async (scope: string, hwnd: number) => {
      calls.dumpTree.push({ scope, hwnd })
      return handlers.dumpTree ? await handlers.dumpTree(scope, hwnd) : makeTree()
    },
    listWindows: async () => {
      calls.listWindows++
      return handlers.listWindows ? await handlers.listWindows() : { ok: true, windows: [] }
    },
    actOnTree: async (payload: any) => {
      calls.actOnTree.push(payload)
      if (handlers.actOnTree) return await handlers.actOnTree(payload)
      return { ...makeTree(), name: payload.findName || 'Salvar', delivery: 'background', method: 'invoke' }
    },
    invokeAction: async (payload: any) => {
      calls.invokeAction.push(payload)
      return handlers.invokeAction ? await handlers.invokeAction(payload) : { ok: true }
    },
    captureDisplayToFile: async () => ({ ok: false, error: 'disabled in test' }),
    captureWindowToFile: async () => ({ ok: false, error: 'disabled in test' }),
    captureDisplayDataUrl: async () => ({ ok: false, error: 'disabled in test' }),
    captureWindowDataUrl: async () => ({ ok: false, error: 'disabled in test' }),
    downscaleJpegToLimit: (buffer: unknown) => buffer,
    describeImage: async () => ({ ok: false, error: 'disabled in test' }),
    listDisplays: async () => [],
  }
  return { provider, calls }
}

const { setUiaProvider, handleDesktopTool } = runtime.__internals

beforeEach(() => {
  finishActiveRuns()
})

afterEach(() => {
  setUiaProvider(null)
  finishActiveRuns()
})

describe('desktop_act guardrails report post-action violations honestly', () => {
  it('does not claim REFUSED when a background-only click was delivered via foreground', async () => {
    const momai = makeMomai()
    await setSettings(momai, { backgroundOnly: true, askBeforeForeground: false })
    const { provider, calls } = makeProvider({
      actOnTree: async () => ({
        ...makeTree(),
        name: 'Salvar',
        delivery: 'foreground',
        method: 'mouse',
      }),
    })
    setUiaProvider(provider)

    const result = await handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'guardrail test', steps: [{ op: 'click', name: 'Salvar' }] },
      content: '',
      momai,
    })

    expect(calls.actOnTree[0].backgroundOnly).toBe(true)
    expect(result.instruction).not.toContain('REFUSED')
    expect(result.instruction).toContain('executed via foreground')
    expect(result.instruction).toContain('aborting after')
    const runId = result.structuredResponse?.data?.runId
    const run = runId ? runs.getRun(runId) : runs.listRuns(1)[0]
    expect(run).toBeTruthy()
    expect(run.steps.some((step: any) => step.kind === 'error' && /executed via foreground/.test(step.label))).toBe(true)
    expect(run.steps.some((step: any) => /refused/i.test(step.label))).toBe(false)
  })

  it('refuses a disallowed bound app before calling the provider', async () => {
    const momai = makeMomai()
    await setSettings(momai, { allowedApps: ['notepad'] })
    const bound = runs.createRun('bound app')
    bound.snapshotApp = 'Chrome'
    const { provider, calls } = makeProvider()
    setUiaProvider(provider)

    const result = await handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'blocked app', steps: [{ op: 'click', name: 'Salvar' }] },
      content: '',
      momai,
    })

    expect(calls.actOnTree).toHaveLength(0)
    expect(result.instruction).toContain('REFUSED')
    expect(runs.getRun(bound.id).steps.some((step: any) => /Step refused/.test(step.label))).toBe(true)
  })
})

describe('desktop_act lifecycle limits and stop', () => {
  it('stops an in-progress plan when desktop_stop_run flips the run status', async () => {
    const momai = makeMomai()
    await setSettings(momai)
    const { provider, calls } = makeProvider()
    setUiaProvider(provider)

    const startedAt = Date.now()
    const actPromise = handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'stop during act', steps: [{ op: 'wait', ms: 5000 }] },
      content: '',
      momai,
    })

    let run: any = null
    while (!run && Date.now() - startedAt < 1000) {
      run = runs.latestActiveRun()
      if (!run) await sleep(10)
    }
    expect(run).toBeTruthy()

    const stopResult = await runtime.execute({
      toolName: 'desktop_stop_run',
      args: { runId: run.id },
      content: '',
      momai,
    })
    expect(stopResult.instruction).toContain('stopped')

    const result = await actPromise
    expect(Date.now() - startedAt).toBeLessThan(1500)
    expect(result.instruction).toContain('TASK STOPPED')
    expect(result.instruction).toContain('run stopped by user')
    expect(result.instruction).toContain('screen not read')
    expect(runs.getRun(run.id).status).toBe('stopped')
    expect(calls.dumpTree).toHaveLength(0)
    expect(calls.actOnTree).toHaveLength(0)
  })

  it('aborts a retry sleep as soon as the run is stopped', async () => {
    const momai = makeMomai()
    await setSettings(momai)
    const { provider, calls } = makeProvider({
      actOnTree: async () => ({ ok: false, error: "Elemento nao encontrado: 'Nope'" }),
    })
    setUiaProvider(provider)

    const startedAt = Date.now()
    const actPromise = handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'stop during retry', steps: [{ op: 'click', name: 'Nope' }] },
      content: '',
      momai,
    })
    let run: any = null
    while (!run && Date.now() - startedAt < 1000) {
      run = runs.latestActiveRun()
      if (!run) await sleep(10)
    }
    while (calls.actOnTree.length === 0 && Date.now() - startedAt < 1000) await sleep(10)
    expect(calls.actOnTree).toHaveLength(1)

    await runtime.execute({
      toolName: 'desktop_stop_run',
      args: { runId: run.id },
      content: '',
      momai,
    })
    const result = await actPromise
    expect(Date.now() - startedAt).toBeLessThan(600)
    expect(result.instruction).toContain('run stopped by user')
    expect(calls.actOnTree).toHaveLength(1)
    expect(calls.dumpTree).toHaveLength(0)
  })

  it('times out old runs and skips the final screen read', async () => {
    const momai = makeMomai()
    await setSettings(momai, { maxRunMinutes: 1 })
    const run = runs.createRun('timeout test')
    run.createdAt = new Date(Date.now() - 2 * 60000).toISOString()
    const { provider, calls } = makeProvider()
    setUiaProvider(provider)

    const result = await handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'timeout test', steps: [{ op: 'click', name: 'Salvar' }] },
      content: '',
      momai,
    })

    expect(result.instruction).toContain('TASK STOPPED')
    expect(result.instruction).toContain('limite de tempo atingido')
    expect(result.instruction).toContain('screen not read')
    expect(runs.getRun(run.id).status).toBe('stopped')
    expect(calls.actOnTree).toHaveLength(0)
    expect(calls.dumpTree).toHaveLength(0)
  })

  it('enforces the expanded select step cap after normalization', async () => {
    const momai = makeMomai()
    await setSettings(momai)
    const { provider, calls } = makeProvider()
    setUiaProvider(provider)
    const steps = Array.from({ length: 60 }, (_, i) => ({
      op: 'select',
      name: `Campo ${i}`,
      option: 'Opcao',
    }))

    const result = await handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'too many expanded steps', steps },
      content: '',
      momai,
    })

    expect(result.instruction).toContain('Max 100 steps after expanding')
    expect(calls.actOnTree).toHaveLength(0)
  })

  it('caps action steps when expanded steps exceed maxSteps', async () => {
    const momai = makeMomai()
    await setSettings(momai, { maxSteps: 1 })
    const { provider, calls } = makeProvider()
    setUiaProvider(provider)

    const result = await handleDesktopTool({
      toolName: 'desktop_act',
      args: {
        objective: 'step cap',
        steps: [
          { op: 'click', name: 'Salvar' },
          { op: 'click', name: 'Fechar' },
        ],
      },
      content: '',
      momai,
    })

    expect(calls.actOnTree).toHaveLength(1)
    expect(result.instruction).toContain('limite de passos atingido (1)')
  })

  it('checks the time limit while waiting, not only before action steps', async () => {
    const momai = makeMomai()
    await setSettings(momai, { maxRunMinutes: 1 })
    const run = runs.createRun('timeout during wait')
    run.createdAt = new Date(Date.now() - 59850).toISOString()
    const { provider, calls } = makeProvider()
    setUiaProvider(provider)

    const result = await handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'timeout during wait', steps: [{ op: 'wait', ms: 10000 }] },
      content: '',
      momai,
    })

    expect(result.instruction).toContain('limite de tempo atingido')
    expect(result.instruction).toContain('screen not read')
    expect(runs.getRun(run.id).status).toBe('stopped')
    expect(calls.dumpTree).toHaveLength(0)
  })
})

describe('runtime execute serialization', () => {
  it('runs concurrent tool executes one at a time', async () => {
    const momai = makeMomai()
    await setSettings(momai)
    let active = 0
    let maxActive = 0
    const { provider } = makeProvider({
      dumpTree: async () => {
        active++
        maxActive = Math.max(maxActive, active)
        await sleep(60)
        active--
        return makeTree()
      },
    })
    setUiaProvider(provider)

    const [a, b] = await Promise.all([
      runtime.execute({ toolName: 'desktop_snapshot', args: { scope: 'active' }, content: '', momai }),
      runtime.execute({ toolName: 'desktop_snapshot', args: { scope: 'active' }, content: '', momai }),
    ])

    expect(maxActive).toBe(1)
    expect(a.instruction).toBeTruthy()
    expect(b.instruction).toBeTruthy()
  })

  it('lets desktop_stop_run bypass the queue while a slow execute is running', async () => {
    const momai = makeMomai()
    await setSettings(momai)
    const { provider } = makeProvider({
      dumpTree: async () => {
        await sleep(250)
        return makeTree()
      },
    })
    setUiaProvider(provider)

    const slow = runtime.execute({ toolName: 'desktop_snapshot', args: { scope: 'active' }, content: '', momai })
    await sleep(30)
    const stopStarted = Date.now()
    const stopped = await runtime.execute({ toolName: 'desktop_stop_run', args: {}, content: '', momai })
    expect(Date.now() - stopStarted).toBeLessThan(150)
    expect(typeof stopped.instruction).toBe('string')
    await slow
  })
})
