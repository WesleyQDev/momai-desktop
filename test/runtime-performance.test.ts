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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `momai-t7-${prefix}-`))
  tempDirs.push(dir)
  return dir
}

const providerOriginals: Record<string, unknown> = {}
function patchProvider(overrides: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(overrides)) {
    if (!(key in providerOriginals)) providerOriginals[key] = provider[key]
    provider[key] = value
  }
}
const originalExecFile = cp.execFile

afterEach(() => {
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

describe('envPath (empty env roots)', () => {
  it('returns null instead of a relative path when the env root is empty', () => {
    vi.stubEnv('T7_EMPTY_ROOT', '')
    expect(internals.envPath('T7_EMPTY_ROOT', 'Desktop')).toBeNull()
    expect(internals.envPath('T7_UNSET_ROOT_XYZ', 'Desktop')).toBeNull()
  })

  it('joins segments under a configured absolute root', () => {
    vi.stubEnv('T7_ROOT', 'C:\\Users\\tester')
    expect(internals.envPath('T7_ROOT', 'Desktop')).toBe(path.join('C:\\Users\\tester', 'Desktop'))
  })
})

describe('sleepMs (deadline / abort)', () => {
  it('caps the sleep to the remaining deadline', async () => {
    const started = Date.now()
    await internals.sleepMs(5000, { deadline: Date.now() + 40 })
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('returns promptly when shouldAbort becomes true', async () => {
    const started = Date.now()
    let aborted = false
    setTimeout(() => { aborted = true }, 30)
    await internals.sleepMs(5000, { shouldAbort: () => aborted })
    expect(Date.now() - started).toBeLessThan(500)
  })

  it('waits normally without options', async () => {
    const started = Date.now()
    await internals.sleepMs(30)
    expect(Date.now() - started).toBeGreaterThanOrEqual(15)
  })
})

describe('mapWithConcurrency', () => {
  it('runs bounded parallel work and preserves input order', async () => {
    let active = 0
    let maxActive = 0
    const results = await internals.mapWithConcurrency([1, 2, 3, 4, 5], 2, async (value: number) => {
      active++
      maxActive = Math.max(maxActive, active)
      await internals.sleepMs(15)
      active--
      return value * 10
    })
    expect(results).toEqual([10, 20, 30, 40, 50])
    expect(maxActive).toBeLessThanOrEqual(2)
    expect(maxActive).toBeGreaterThanOrEqual(1)
  })
})

describe('fetchStartApps cache (single-flight, no failed/empty cache)', () => {
  it('dedupes concurrent lookups and caches successful non-empty results', async () => {
    let calls = 0
    cp.execFile = (_file: string, _args: string[], optsOrCb: any, maybeCb: any) => {
      const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb
      calls++
      setTimeout(() => cb(null, JSON.stringify([{ Name: 'Notepad', AppID: 'notepad.exe' }])), 10)
      return { kill() {} }
    }
    const [a, b, c] = await Promise.all([
      internals.fetchStartApps(),
      internals.fetchStartApps(),
      internals.fetchStartApps(),
    ])
    expect(calls).toBe(1)
    expect(a).toEqual([{ name: 'Notepad', appId: 'notepad.exe' }])
    expect(b).toEqual(a)
    expect(c).toEqual(a)

    const cached = await internals.fetchStartApps()
    expect(calls).toBe(1)
    expect(cached).toEqual(a)
  })

  it('does not cache a failed/empty result and retries next call', async () => {
    let calls = 0
    cp.execFile = (_file: string, _args: string[], optsOrCb: any, maybeCb: any) => {
      const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb
      calls++
      if (calls === 1) cb(new Error('powershell failed'), '')
      else cb(null, JSON.stringify([{ Name: 'Calculator', AppID: 'calc' }]))
      return { kill() {} }
    }
    await expect(internals.fetchStartApps()).resolves.toEqual([])
    expect(calls).toBe(1)
    await expect(internals.fetchStartApps()).resolves.toEqual([{ name: 'Calculator', appId: 'calc' }])
    expect(calls).toBe(2)
    await expect(internals.fetchStartApps()).resolves.toEqual([{ name: 'Calculator', appId: 'calc' }])
    expect(calls).toBe(2)
  })

  it('ignores a late callback after the call settled', async () => {
    let calls = 0
    let firstCb: any = null
    cp.execFile = (_file: string, _args: string[], optsOrCb: any, maybeCb: any) => {
      const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb
      calls++
      if (calls === 1) {
        firstCb = cb
        cb(null, '')
      } else {
        cb(null, JSON.stringify([{ Name: 'Fresh', AppID: 'fresh.app' }]))
      }
      return { kill() {} }
    }
    await expect(internals.fetchStartApps()).resolves.toEqual([])
    firstCb(null, JSON.stringify([{ Name: 'Late', AppID: 'late.app' }]))
    await expect(internals.fetchStartApps()).resolves.toEqual([{ name: 'Fresh', appId: 'fresh.app' }])
    expect(calls).toBe(2)
    await expect(internals.fetchStartApps()).resolves.toEqual([{ name: 'Fresh', appId: 'fresh.app' }])
    expect(calls).toBe(2)
  })
})

describe('index scan single-flight, yield and root dedupe', () => {
  it('builds once for overlapping calls and walks each user root once', async () => {
    const root = makeTempDir('index')
    const home = path.join(root, 'home')
    const desktop = path.join(home, 'Desktop')
    const docs = path.join(home, 'Documents')
    const downloads = path.join(home, 'Downloads')
    const emptyA = path.join(root, 'empty-appdata')
    const emptyB = path.join(root, 'empty-programdata')
    const emptyC = path.join(root, 'empty-public')
    const emptyD = path.join(root, 'empty-local')
    const emptyE = path.join(root, 'empty-pf')
    const emptyF = path.join(root, 'empty-pf86')
    for (const dir of [desktop, docs, downloads, emptyA, emptyB, emptyC, emptyD, emptyE, emptyF]) {
      fs.mkdirSync(dir, { recursive: true })
    }
    fs.writeFileSync(path.join(desktop, 'Notes.txt'), 'hello')
    fs.writeFileSync(path.join(desktop, 'Demo.exe'), 'fake')
    fs.writeFileSync(path.join(docs, 'Report.pdf'), 'fake')
    fs.writeFileSync(path.join(downloads, 'Archive.zip'), 'fake')
    vi.stubEnv('USERPROFILE', home)
    vi.stubEnv('APPDATA', emptyA)
    vi.stubEnv('PROGRAMDATA', emptyB)
    vi.stubEnv('PUBLIC', emptyC)
    vi.stubEnv('LOCALAPPDATA', emptyD)
    vi.stubEnv('PROGRAMFILES', emptyE)
    vi.stubEnv('PROGRAMFILES(X86)', emptyF)
    vi.stubEnv('PATH', '')
    internals.resetRuntimeCachesForTests()

    const nodeFs = require('node:fs') as any
    const originalReaddir = nodeFs.promises.readdir
    const seenDirs: string[] = []
    nodeFs.promises.readdir = async (dirPath: string, opts?: unknown) => {
      seenDirs.push(path.resolve(dirPath))
      await new Promise((resolve) => setTimeout(resolve, 5))
      return originalReaddir.call(nodeFs.promises, dirPath, opts)
    }
    try {
      const [first, second] = await Promise.all([
        internals.getOrRefreshIndex(),
        internals.getOrRefreshIndex(),
      ])
      expect(first).toBe(second)
      expect(first.some((item: any) => item.name === 'Demo' && item.type === 'Programa')).toBe(true)
      expect(first.some((item: any) => item.name === 'Notes' && item.type === 'Arquivo')).toBe(true)
      expect(first.some((item: any) => item.name === 'Report')).toBe(true)
      expect(first.some((item: any) => item.name === 'Archive')).toBe(true)
      const countDir = (target: string) => seenDirs.filter((dir) => dir === path.resolve(target)).length
      expect(countDir(desktop)).toBe(1)
      expect(countDir(docs)).toBe(1)
      expect(countDir(downloads)).toBe(1)
      // No relative env-root paths such as "Microsoft/Windows/..." were walked.
      expect(seenDirs.every((dir) => path.isAbsolute(dir))).toBe(true)
    } finally {
      nodeFs.promises.readdir = originalReaddir
    }
  })

  it('keeps scoring behavior stable with precomputed fields', () => {
    expect(internals.scoreItem({ name: 'Chrome', path: 'C:\\x', type: 'Programa', category: 'Navegador' }, '')).toBe(0)
    expect(
      internals.scoreItem({ name: 'Chrome', path: 'C:\\x', type: 'Programa', category: 'Navegador' }, 'chrome')
    ).toBe(1)
    const item = { name: 'Chrome', path: 'C:\\x', type: 'Programa', category: 'Navegador' }
    const snapshot = JSON.stringify(item)
    internals.scoreItem(item, 'chrome')
    expect(JSON.stringify(item)).toBe(snapshot)
  })
})

describe('replay frames (unique names, external delete, async prune)', () => {
  function frameRun(runId?: string) {
    return runs.createRun('frame test')
  }

  it('allocates monotonic names under concurrent captures and never reuses deleted numbers', async () => {
    const cacheDir = makeTempDir('frames')
    vi.stubEnv('MOMAI_EXTENSION_CACHE_DIR', cacheDir)
    internals.resetRuntimeCachesForTests()
    patchProvider({
      isSupported: () => true,
      captureDisplayToFile: async (outPath: string) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true })
        fs.writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
        return { ok: true, path: outPath }
      },
    })
    const run = frameRun()
    const frames = await Promise.all([
      internals.captureRunFrame(run, 'one'),
      internals.captureRunFrame(run, 'two'),
      internals.captureRunFrame(run, 'three'),
    ])
    expect(frames.every((frame: string) => typeof frame === 'string')).toBe(true)
    expect(new Set(frames).size).toBe(3)
    const names = frames.map((frame: string) => frame.split('/').pop()).sort()
    expect(names).toEqual(['step-01.jpg', 'step-02.jpg', 'step-03.jpg'])

    fs.rmSync(path.join(cacheDir, 'frames', run.id, 'step-01.jpg'), { force: true })
    const next = await internals.captureRunFrame(run, 'four')
    expect(next.split('/').pop()).toBe('step-04.jpg')
  })

  it('prunes old frame run directories asynchronously on the first capture', async () => {
    const cacheDir = makeTempDir('frames-prune')
    vi.stubEnv('MOMAI_EXTENSION_CACHE_DIR', cacheDir)
    internals.resetRuntimeCachesForTests()
    patchProvider({
      isSupported: () => true,
      captureDisplayToFile: async (outPath: string) => {
        fs.mkdirSync(path.dirname(outPath), { recursive: true })
        fs.writeFileSync(outPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
        return { ok: true, path: outPath }
      },
    })
    const base = path.join(cacheDir, 'frames')
    const past = Date.now() - 60_000
    for (let i = 0; i < 12; i++) {
      const dir = path.join(base, `old-${String(i).padStart(2, '0')}`)
      fs.mkdirSync(dir, { recursive: true })
      fs.utimesSync(dir, new Date(past + i * 1000), new Date(past + i * 1000))
    }
    const run = frameRun()
    await internals.captureRunFrame(run, 'current')
    const dirs = fs.readdirSync(base)
    expect(dirs.length).toBeLessThanOrEqual(10)
    expect(dirs).not.toContain('old-00')
    expect(dirs).toContain(run.id)
  })
})

describe('hoisted constants', () => {
  it('formats the snapshot header lifetime from the shared TTL export', () => {
    const expected = Math.round(Number(runs.SNAPSHOT_TTL_MS) / 1000)
    const header = internals.formatSnapshotHeader({ appName: 'A', snapshotId: 's1' })
    expect(header).toContain(`(refs expire in ~${expected}s)`)
  })

  it('prioritizes the likely close button locale and dedupes candidate names', () => {
    const pt = internals.prioritizedCloseButtonCandidates('pt-BR')
    expect(pt[0]).toEqual({ name: 'Fechar', role: 'Button' })
    expect(pt).toHaveLength(6)
    expect(new Set(pt.map((c: any) => c.name.toLowerCase())).size).toBe(6)
    expect(internals.prioritizedCloseButtonCandidates('de-DE')[0].name).toBe('Schließen')
    expect(internals.prioritizedCloseButtonCandidates('en-US')[0].name).toBe('Close')
  })

  it('wraps unknown errors safely via errorMessage', () => {
    expect(internals.errorMessage(new Error('boom'))).toBe('boom')
    expect(internals.errorMessage('plain')).toBe('plain')
    expect(internals.errorMessage(null)).toBe('unknown error')
    expect(internals.errorMessage({})).toBe('unknown error')
  })
})
