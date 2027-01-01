import { describe, it, expect, afterEach, vi } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as any
const provider = require('../uia/provider.ts') as any
const runs = require('../desktop/runs.ts') as any
const cp = require('node:child_process') as any
const internals = runtime.__internals

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `momai-t7-int-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

function makeMomai(initialSettings: Record<string, unknown> | null = null) {
  const store = new Map<string, unknown>()
  if (initialSettings) store.set('desktop-settings', initialSettings)
  const events: Array<{ type: string; data: unknown }> = []
  return {
    storage: {
      get: async (key: string) => (store.has(key) ? store.get(key) : null),
      set: async (key: string, value: unknown) => { store.set(key, value) },
    },
    sendEvent: async (type: string, data: unknown) => { events.push({ type, data }) },
    log: () => {},
    _store: store,
    _events: events,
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
const originalExecFile = cp.execFile

function mockStartApps(candidates: Array<{ Name: string; AppID: string }>, onLaunch?: (command: string) => void) {
  let launchCalls = 0
  cp.execFile = (_file: string, args: string[], optsOrCb: any, maybeCb: any) => {
    const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb
    const command = Array.isArray(args) ? args.join(' ') : ''
    if (command.includes('Get-StartApps')) {
      setTimeout(() => cb(null, JSON.stringify(candidates)), 1)
    } else {
      launchCalls++
      onLaunch?.(command)
      setTimeout(() => cb(null, ''), 1)
    }
    return { kill() {} }
  }
  return () => launchCalls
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
  cp.execFile = originalExecFile
  internals.resetRuntimeCachesForTests()
  vi.unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* best effort */ }
  }
})

describe('execute-level desktop tool handlers (registry dispatch)', () => {
  it('handles run inspection, frames, settings and stop_run per tool', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: ['notepad'], recordVisuals: true })
    const run = runs.createRun('inspect me')
    runs.appendStep(run.id, { kind: 'snapshot', label: 'Read 3 elements' })

    const listed = await runtime.execute({ toolName: 'desktop_list_runs', args: {}, content: '', momai })
    const listedPayload = JSON.parse(listed.instruction)
    expect(listedPayload.runs.some((r: any) => r.id === run.id)).toBe(true)

    const got = await runtime.execute({ toolName: 'desktop_get_run', args: { runId: run.id }, content: '', momai })
    expect(got.structuredResponse.type).toBe('momai-desktop-run')
    expect(JSON.parse(got.instruction).runId).toBe(run.id)

    const frames = await runtime.execute({ toolName: 'desktop_get_frames', args: { runId: run.id }, content: '', momai })
    expect(frames.frames).toEqual([])
    expect(frames.framesTruncated).toBe(false)
    expect(frames.framesTotal).toBe(0)

    const settings = await runtime.execute({ toolName: 'desktop_settings', args: {}, content: '', momai })
    expect(JSON.parse(settings.instruction).settings.allowedApps).toEqual(['notepad'])

    const stopped = await runtime.execute({ toolName: 'desktop_stop_run', args: { runId: run.id }, content: '', momai })
    expect(JSON.parse(stopped.instruction).status).toBe('stopped')
    expect(runs.getRun(run.id).status).toBe('stopped')
    expect(momai._events.some((e: any) => e.type === 'desktop_run_finished' && e.data.status === 'stopped')).toBe(true)
  })

  it('handles desktop_describe and pointer type/press through the same registry', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: [], recordVisuals: false })
    patchProvider({
      isSupported: () => true,
      listWindows: async () => ({ ok: true, windows: [{ hwnd: 7, title: 'notes - Notepad', app: 'notepad' }] }),
      captureWindowDataUrl: async () => ({ ok: true, dataUrl: 'data:image/jpeg;base64,AAA' }),
      describeImage: async () => ({ ok: false, unavailable: true, error: 'no vision' }),
      dumpTree: async () => tree(),
      invokeAction: async (payload: any) => ({
        ok: true,
        appName: 'notepad',
        windowTitle: 'notes.txt - Notepad',
        hwnd: 101,
        delivery: 'background',
        method: payload.action === 'press' ? 'sendkeys' : 'value',
        nodes: [node('Save'), node('Editor', 'Edit'), node('Close')],
      }),
    })
    const describe = await runtime.execute({
      toolName: 'desktop_describe',
      args: { app: 'Notepad' },
      content: '',
      momai,
    })
    expect(describe.frames).toEqual([{ dataUrl: 'data:image/jpeg;base64,AAA', caption: expect.any(String) }])
    expect(describe.instruction).toContain('Screenshot attached')

    const snap = await runtime.execute({ toolName: 'desktop_snapshot', args: {}, content: '', momai })
    expect(snap.instruction).toContain('App: notepad')
    const typed = await runtime.execute({ toolName: 'desktop_type', args: { ref: 2, text: 'hello' }, content: '', momai })
    expect(typed.instruction).toContain('done')
    const pressed = await runtime.execute({ toolName: 'desktop_press', args: { ref: 2, key: 'Enter' }, content: '', momai })
    expect(pressed.instruction).toContain('done')
  })

  it('rejects unknown tools and hidden desktop names without scanning or acting', async () => {
    const momai = makeMomai()
    await configure(momai)
    patchProvider({ isSupported: () => true })
    const calls: string[] = []
    patchProvider({
      dumpTree: async () => { calls.push('dumpTree'); return tree() },
      invokeAction: async () => { calls.push('invokeAction'); return { ok: true } },
      listWindows: async () => { calls.push('listWindows'); return { ok: true, windows: [] } },
    })
    const unknown = await runtime.execute({ toolName: 'totally_unknown', args: {}, content: 'open chrome', momai })
    expect(unknown.instruction).toMatch(/Unknown tool/i)
    const undefinedTool = await runtime.execute({ toolName: undefined, args: {}, content: 'open chrome', momai })
    expect(undefinedTool.instruction).toMatch(/Unknown tool/i)
    const hidden = await runtime.execute({ toolName: 'desktop_does_not_exist', args: {}, content: '', momai })
    expect(hidden.instruction).toMatch(/Unknown desktop tool/i)
    expect(calls).toEqual([])
  })
})

describe('launch and guardrail ordering', () => {
  it('launches in background through the Start index, records events and avoids the fixed 2s settle', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: ['notepad'] })
    const launchCalls = mockStartApps([{ Name: 'Notepad', AppID: 'notepad.exe' }])
    let invoked = 0
    patchProvider({
      isSupported: () => true,
      listWindows: async () => ({
        ok: true,
        windows: [{ hwnd: 101, title: 'notes.txt - Notepad', app: 'notepad' }],
      }),
      dumpTree: async () => tree({ appName: 'notepad', windowTitle: 'notes.txt - Notepad' }),
      invokeAction: async () => { invoked++; return { ok: true } },
    })
    const started = Date.now()
    const res = await runtime.execute({ toolName: 'desktop_launch', args: { query: 'Notepad' }, content: '', momai })
    const elapsed = Date.now() - started
    expect(res.instruction).toContain('Launched')
    expect(res.instruction).toContain('Notepad')
    expect(launchCalls()).toBe(1)
    expect(invoked).toBe(0)
    expect(elapsed).toBeLessThan(1500)
    const run = runs.latestActiveRun()
    expect(run).toBeTruthy()
    expect(run.steps.some((s: any) => s.kind === 'action')).toBe(true)
    expect(momai._events.some((e: any) => e.type === 'desktop_run_step' && e.data.runId === run.id)).toBe(true)
  })

  it('blocks a launched app outside the allowlist before exposing refs', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: ['notepad'] })
    mockStartApps([{ Name: 'Chrome', AppID: 'chrome.exe' }])
    let invoked = 0
    patchProvider({
      isSupported: () => true,
      listWindows: async () => ({
        ok: true,
        windows: [{ hwnd: 202, title: 'New Tab', app: 'chrome' }],
      }),
      dumpTree: async () => tree({ appName: 'chrome', windowTitle: 'New Tab' }),
      invokeAction: async () => { invoked++; return { ok: true } },
    })
    const res = await runtime.execute({ toolName: 'desktop_launch', args: { query: 'Chrome' }, content: '', momai })
    expect(res.instruction).toMatch(/App "chrome" is not in the allowed list/i)
    expect(invoked).toBe(0)
    const run = runs.latestActiveRun()
    expect(run.steps.some((s: any) => s.kind === 'error' && /not in (the )?allowed list/i.test(s.label))).toBe(true)
  })

  it('rebinds a background launch from list-windows without dumping the foreground tree', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: ['msedge', 'electron'] })
    mockStartApps([{ Name: 'Microsoft Edge', AppID: 'MSEdge' }])
    let dumps = 0
    let invoked = 0
    patchProvider({
      isSupported: () => true,
      listWindows: async () => ({
        ok: true,
        windows: [{ hwnd: 404, title: 'YouTube - Microsoft Edge', app: 'msedge' }],
      }),
      dumpTree: async () => { dumps++; return tree({ appName: 'electron', windowTitle: 'MomAI', hwnd: 9 }) },
      invokeAction: async () => { invoked++; return { ok: true } },
    })
    const started = Date.now()
    const res = await runtime.execute({ toolName: 'desktop_launch', args: { query: 'Microsoft Edge' }, content: '', momai })
    const elapsed = Date.now() - started
    expect(res.instruction).toContain('Launched')
    expect(res.instruction).toContain('Microsoft Edge')
    expect(dumps).toBe(0)
    expect(invoked).toBe(0)
    expect(elapsed).toBeLessThan(1500)
    const run = runs.latestActiveRun()
    expect(run?.targetHwnd).toBe(404)
    expect(run?.snapshotApp).toBe('msedge')
  })

  it('refuses the keystroke fallback before touching input when foreground is blocked', async () => {
    const momai = makeMomai()
    await configure(momai, { backgroundOnly: true, askBeforeForeground: true })
    mockStartApps([])
    let invoked = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => tree(),
      invokeAction: async () => { invoked++; return { ok: true } },
    })
    const res = await runtime.execute({ toolName: 'desktop_launch', args: { query: 'Unindexed App' }, content: '', momai })
    expect(res.instruction).toContain('allowForeground:true')
    expect(invoked).toBe(0)
  })
})

describe('snapshot, find and click relocation', () => {
  it('rejects a snapshot outside the allowlist and keeps desktop_find a pure cache lookup', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: ['notepad'], recordVisuals: false })
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => tree({ appName: 'chrome', windowTitle: 'Tab' }),
    })
    const blocked = await runtime.execute({ toolName: 'desktop_snapshot', args: {}, content: '', momai })
    expect(blocked.instruction).toContain('App "chrome" is not in the allowed list')
    expect(runs.latestActiveRun()).toBeNull()

    await configure(momai, { allowedApps: [] })
    const cacheDir = makeTempDir('findframes')
    vi.stubEnv('MOMAI_EXTENSION_CACHE_DIR', cacheDir)
    internals.resetRuntimeCachesForTests()
    let captures = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => tree(),
      captureDisplayToFile: async (outPath: string) => {
        captures++
        fs.mkdirSync(path.dirname(outPath), { recursive: true })
        fs.writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
        return { ok: true, path: outPath }
      },
    })
    await configure(momai, { allowedApps: [], recordVisuals: true })
    const snap = await runtime.execute({
      toolName: 'desktop_snapshot',
      args: { objective: 'find test' },
      content: '',
      momai,
    })
    expect(snap.instruction).toContain('App: notepad')
    expect(snap.instruction).toContain('snapshotId:')
    const run = runs.latestActiveRun()
    expect(run).toBeTruthy()
    const stepsAfterSnapshot = run.steps.length
    const capturesAfterSnapshot = captures
    expect(capturesAfterSnapshot).toBe(1)

    const found = await runtime.execute({ toolName: 'desktop_find', args: { query: 'Save' }, content: '', momai })
    expect(found.instruction).toContain('Matches for "Save"')
    expect(run.steps.length).toBe(stepsAfterSnapshot)
    expect(captures).toBe(capturesAfterSnapshot)
  })

  it('relocates a missing element once on click and retries with the fresh path', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: [], recordVisuals: false })
    let dumpCalls = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => {
        dumpCalls++
        if (dumpCalls === 1) {
          return tree({
            nodes: [
              node('Save', 'Button', {
                path: [
                  { control: 'Window', name: 'root', index: 0 },
                  { control: 'Button', name: 'save', index: 0 },
                ],
              }),
              node('Editor', 'Edit'),
              node('Close'),
            ],
          })
        }
        return tree({
          nodes: [
            node('Save', 'Button', {
              path: [
                { control: 'Window', name: 'fresh-root', index: 0 },
                { control: 'Button', name: 'save', index: 0 },
              ],
            }),
            node('Editor', 'Edit'),
            node('Close'),
          ],
        })
      },
    })
    const payloads: any[] = []
    patchProvider({
      invokeAction: async (payload: any) => {
        payloads.push(payload)
        if (payloads.length === 1) return { ok: false, error: 'Elemento nao encontrado' }
        return {
          ok: true,
          appName: 'notepad',
          windowTitle: 'notes.txt - Notepad',
          hwnd: 101,
          delivery: 'background',
          method: 'invoke',
          nodes: [node('Saved', 'Text'), node('Editor', 'Edit'), node('Close')],
        }
      },
    })
    const snap = await runtime.execute({ toolName: 'desktop_snapshot', args: { objective: 'click task' }, content: '', momai })
    expect(snap.instruction).toContain('[1] Button "Save"')
    const res = await runtime.execute({ toolName: 'desktop_click', args: { ref: 1 }, content: '', momai })
    expect(payloads).toHaveLength(2)
    expect(payloads[0].path.map((seg: any) => seg.name)).toEqual(['root', 'save'])
    expect(payloads[1].path.map((seg: any) => seg.name)).toEqual(['fresh-root', 'save'])
    expect(res.instruction).toContain('done')
    const run = runs.latestActiveRun()
    expect(run.steps.some((s: any) => s.kind === 'info')).toBe(true)
    expect(run.steps.some((s: any) => s.kind === 'action')).toBe(true)
  })
})

describe('screenshot, show_image and display capture concurrency', () => {
  it('saves a window screenshot and shows it as an image card', async () => {
    const storageDir = makeTempDir('storage')
    const cacheDir = makeTempDir('cache')
    vi.stubEnv('MOMAI_EXTENSION_STORAGE_DIR', storageDir)
    vi.stubEnv('MOMAI_EXTENSION_CACHE_DIR', cacheDir)
    const momai = makeMomai()
    await configure(momai)
    patchProvider({
      isSupported: () => true,
      listWindows: async () => ({ ok: true, windows: [{ hwnd: 5, title: 'notes.txt - Notepad', app: 'notepad' }] }),
      captureWindowToFile: async (hwnd: number, outPath: string) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true })
        fs.writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
        return { ok: true, path: outPath, width: 60, height: 20, method: 'printwindow' }
      },
    })
    const shot = await runtime.execute({
      toolName: 'desktop_screenshot',
      args: { scope: 'window', app: 'Notepad' },
      content: '',
      momai,
    })
    const shotPayload = JSON.parse(shot.instruction)
    expect(shotPayload.ok).toBe(true)
    expect(shotPayload.saved).toHaveLength(1)
    const savedPath = shotPayload.saved[0].path
    expect(fs.existsSync(savedPath)).toBe(true)

    const card = await runtime.execute({
      toolName: 'desktop_show_image',
      args: { paths: [savedPath] },
      content: '',
      momai,
    })
    expect(card.structuredResponse.type).toBe('momai-desktop-image')
    expect(card.structuredResponse.data.images).toHaveLength(1)
    expect(card.structuredResponse.data.images[0].url.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(JSON.parse(card.instruction).ok).toBe(true)
  })

  it('captures all displays with bounded parallelism preserving display order', async () => {
    const storageDir = makeTempDir('storage-all')
    const cacheDir = makeTempDir('cache-all')
    vi.stubEnv('MOMAI_EXTENSION_STORAGE_DIR', storageDir)
    vi.stubEnv('MOMAI_EXTENSION_CACHE_DIR', cacheDir)
    const momai = makeMomai()
    await configure(momai)
    let active = 0
    let maxActive = 0
    const calls: Array<{ screen: number | undefined; started: number }> = []
    patchProvider({
      isSupported: () => true,
      listDisplays: async () => [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }],
      captureDisplayToFile: async (outPath: string, opts: any) => {
        active++
        maxActive = Math.max(maxActive, active)
        calls.push({ screen: opts && opts.screen, started: Date.now() })
        await new Promise((resolve) => setTimeout(resolve, 35))
        active--
        fs.mkdirSync(path.dirname(outPath), { recursive: true })
        fs.writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
        return { ok: true, path: outPath, display: opts && opts.screen }
      },
    })
    const res = await runtime.execute({ toolName: 'desktop_screenshot', args: { scope: 'all' }, content: '', momai })
    const payload = JSON.parse(res.instruction)
    expect(payload.ok).toBe(true)
    expect(payload.saved).toHaveLength(4)
    expect(maxActive).toBeLessThanOrEqual(3)
    expect(maxActive).toBeGreaterThanOrEqual(2)
    const suffixes = payload.saved.map((item: any) => {
      const match = /-d(\d+)-/.exec(path.basename(item.path))
      return match ? Number(match[1]) : null
    })
    expect(suffixes).toEqual([1, 2, 3, 4])
    expect(calls.map((c) => c.screen).sort()).toEqual([0, 1, 2, 3])
  })
})

describe('desktop_act lifecycle', () => {
  it('stops a running plan when desktop_stop_run fires mid-step and skips the final screen read', async () => {
    const momai = makeMomai()
    await configure(momai, { allowedApps: [], recordVisuals: false, backgroundOnly: false, askBeforeForeground: false })
    let actCalls = 0
    let dumpCalls = 0
    patchProvider({
      isSupported: () => true,
      dumpTree: async () => { dumpCalls++; return tree() },
      actOnTree: async (payload: any) => {
        actCalls++
        await runtime.execute({ toolName: 'desktop_stop_run', args: {}, content: '', momai })
        return {
          ok: true,
          name: payload.findName || 'One',
          appName: 'notepad',
          windowTitle: 'notes.txt - Notepad',
          hwnd: 101,
          delivery: 'background',
          method: 'invoke',
          nodes: [node('One'), node('Two'), node('Close')],
        }
      },
    })
    const res = await internals.handleDesktopTool({
      toolName: 'desktop_act',
      args: { objective: 'stop test', steps: [{ op: 'click', name: 'One' }, { op: 'click', name: 'Two' }] },
      content: '',
      momai,
    })
    expect(actCalls).toBe(1)
    expect(dumpCalls).toBe(0)
    expect(res.instruction).toContain('TASK STOPPED')
    expect(res.structuredResponse.data.status).toBe('stopped')
    const run = runs.latestActiveRun()
    // The stopped run is no longer active; find it by the card id.
    const recorded = runs.getRun(res.structuredResponse.data.runId)
    expect(run).toBeNull()
    expect(recorded.status).toBe('stopped')
    expect(recorded.steps.some((s: any) => s.kind === 'info')).toBe(true)
    expect(momai._events.some((e: any) => e.type === 'desktop_run_finished' && e.data.status === 'stopped')).toBe(true)
  })
})

describe('shared snapshot builder', () => {
  it('builds header, screen markers, truncation tail and opaque warning from one path', () => {
    const run: any = { id: 'run-shared', steps: [], targetHwnd: 0 }
    const built = internals.buildSnapshotResult({
      run,
      tree: {
        ok: true,
        appName: 'Notepad',
        windowTitle: 'notes.txt',
        hwnd: 101,
        truncated: true,
        nodes: [node(''), node('', 'Pane'), node('', 'Pane')],
      },
      scope: 'active',
      maxLines: 10,
    })
    expect(built.snapshotId).toBeTruthy()
    expect(run.snapshotId).toBe(built.snapshotId)
    expect(run.snapshotApp).toBe('Notepad')
    expect(run.snapshotTitle).toBe('notes.txt')
    expect(built.text).toContain('SCREEN DATA')
    expect(built.text).toContain('END SCREEN DATA')
    expect(built.text).toContain('snapshotId:')
    expect(built.text).toContain('List truncated')
    expect(built.text).toContain('OPAQUE SCREEN')
    expect(internals.buildSnapshotResult({ run, tree: { ok: true, nodes: [] }, scope: 'active' })).toBeNull()
  })
})
