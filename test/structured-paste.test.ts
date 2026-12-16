import { describe, it, expect, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as any
const provider = require('../uia/provider.ts') as any
const runs = require('../desktop/runs.ts') as any
const internals = runtime.__internals

function makeMomai() {
  const store = new Map<string, unknown>()
  return {
    storage: {
      get: async (key: string) => (store.has(key) ? store.get(key) : null),
      set: async (key: string, value: unknown) => { store.set(key, value) },
    },
    sendEvent: async () => {},
    log: () => {},
  }
}

async function configure(momai: any) {
  await runs.saveSettings(momai, {
    allowedApps: [],
    recordVisuals: false,
    maxSteps: 50,
    maxRunMinutes: 10,
    safeStop: true,
    backgroundOnly: false,
    askBeforeForeground: false,
  })
}

function node(name: string, control: string, extra: Record<string, unknown> = {}) {
  return {
    control,
    name,
    automationId: '',
    rect: { x: 10, y: 10, w: 80, h: 20 },
    enabled: true,
    depth: 1,
    path: [
      { control: 'Window', name: 'root', index: 0 },
      { control, name, index: 0 },
    ],
    patterns: {},
    ...extra,
  }
}

function sheetTree() {
  return {
    ok: true,
    appName: 'EXCEL',
    windowTitle: 'Pasta1 - Excel',
    hwnd: 101,
    truncated: false,
    nodes: [
      node('Salvar', 'Button'),
      node('Barra de Formulas', 'Edit', { automationId: 'FormulaBar' }),
      node('"A" 1', 'DataItem'),
      node('Editor', 'Document'),
    ],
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

async function snapshotWithTree(momai: any) {
  const snap = await runtime.execute({ toolName: 'desktop_snapshot', args: {}, content: '', momai })
  expect(snap.instruction).toContain('App: EXCEL')
  const stored = runs.latestSnapshot()
  const nodes = stored?.snapshot?.nodes || []
  return {
    edit: nodes.find((n: any) => n.control === 'Edit'),
    cell: nodes.find((n: any) => n.control === 'DataItem'),
    document: nodes.find((n: any) => n.control === 'Document'),
  }
}

const matrix = 'Data\tDescricao\tSaldo\n01/12/2026\tSaldo inicial\t=1500-0\n02/12/2026\tVenda\t=1500+850'

describe('structured text paste routing', () => {
  it('refuses tabs/newlines sent to a single-line Edit instead of typing raw TSV', async () => {
    const momai = makeMomai()
    await configure(momai)
    let invoked = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => sheetTree(),
      invokeAction: async () => { invoked++; return { ok: true } },
    })
    const refs = await snapshotWithTree(momai)
    expect(refs.edit).toBeTruthy()
    const res = await runtime.execute({
      toolName: 'desktop_type',
      args: { ref: refs.edit.ref, text: matrix },
      content: '',
      momai,
    })
    expect(invoked).toBe(0)
    expect(res.instruction).toContain('Nao digitei')
    expect(res.instruction).toContain('Edit')
    expect(res.instruction).toContain('DataItem')
  })

  it('routes a TSV block on a grid cell to clipboard paste instead of setvalue', async () => {
    const momai = makeMomai()
    await configure(momai)
    const payloads: any[] = []
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => sheetTree(),
      invokeAction: async (payload: any) => {
        payloads.push(payload)
        return {
          ok: true,
          name: payload.name,
          appName: 'EXCEL',
          windowTitle: 'Pasta1 - Excel',
          hwnd: 101,
          delivery: 'foreground',
          method: 'clipboard-paste',
          pasteVerified: true,
          lastInputTick: 555,
          nodes: sheetTree().nodes,
        }
      },
    })
    const refs = await snapshotWithTree(momai)
    expect(refs.cell).toBeTruthy()
    const res = await runtime.execute({
      toolName: 'desktop_type',
      args: { ref: refs.cell.ref, text: matrix },
      content: '',
      momai,
    })
    expect(payloads).toHaveLength(1)
    expect(payloads[0].action).toBe('paste')
    expect(payloads[0].text).toBe(matrix)
    expect(payloads[0].verifyPaste).toBe(true)
    expect(payloads[0].targetControl).toBe('dataitem')
    expect(res.instruction).toContain('done')
    expect(res.instruction).toContain('Colagem em bloco verificada')
  })

  it('keeps plain single-line text on the fast setvalue path', async () => {
    const momai = makeMomai()
    await configure(momai)
    const payloads: any[] = []
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => sheetTree(),
      invokeAction: async (payload: any) => {
        payloads.push(payload)
        return {
          ok: true,
          name: payload.name,
          appName: 'EXCEL',
          windowTitle: 'Pasta1 - Excel',
          hwnd: 101,
          delivery: 'background',
          method: 'value',
          nodes: sheetTree().nodes,
        }
      },
    })
    const refs = await snapshotWithTree(momai)
    await runtime.execute({
      toolName: 'desktop_type',
      args: { ref: refs.edit.ref, text: 'Pasta1' },
      content: '',
      momai,
    })
    expect(payloads[0].action).toBe('setvalue')
    expect(payloads[0].text).toBe('Pasta1')
  })

  it('allows multiline text on a Document target to use paste', async () => {
    const momai = makeMomai()
    await configure(momai)
    const payloads: any[] = []
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => sheetTree(),
      invokeAction: async (payload: any) => {
        payloads.push(payload)
        return {
          ok: true,
          name: payload.name,
          appName: 'EXCEL',
          windowTitle: 'Pasta1 - Excel',
          hwnd: 101,
          delivery: 'foreground',
          method: 'clipboard-paste',
          nodes: sheetTree().nodes,
        }
      },
    })
    const refs = await snapshotWithTree(momai)
    expect(refs.document).toBeTruthy()
    await runtime.execute({
      toolName: 'desktop_type',
      args: { ref: refs.document.ref, text: 'linha 1\nlinha 2' },
      content: '',
      momai,
    })
    expect(payloads[0].action).toBe('paste')
    expect(payloads[0].verifyPaste).toBe(false)
    expect(payloads[0].targetControl).toBe('document')
  })
})
