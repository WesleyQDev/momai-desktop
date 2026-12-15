import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'

const require = createRequire(import.meta.url)
const jpeg = require('jpeg-js')
const provider = require('../uia/provider.ts') as {
  isSupported: () => boolean
  dumpTree: (scope: string, hwnd?: unknown) => Promise<any>
  listWindows: () => Promise<any>
  invokeAction: (action: unknown) => Promise<any>
  actOnTree: (action: unknown) => Promise<any>
  captureWindowToFile: (hwnd: unknown, outPath: string, opts?: unknown) => Promise<any>
  captureWindowDataUrl: (hwnd: unknown, opts?: unknown) => Promise<any>
  __internals: {
    normalizeWindowHandle: (value: unknown, opts?: { allowOmitted?: boolean }) => number | null
    buildActionPayload: (action: unknown, defaults?: unknown) => string
    downscaleBufferDetailed: (buffer: any, maxWidth?: number, quality?: number) => { buffer: any; width: number; height: number }
    captureCacheRoot: () => string
    createPrivateCaptureTarget: () => Promise<{ dir: string; file: string }>
    MAX_PAYLOAD_BYTES: number
    setExecFileForTests: (fn: any) => void
    resetExecFileForTests: () => void
    setPlatformForTests: (platform: string | null) => void
    resetPlatformForTests: () => void
    getActiveScriptCountForTests: () => number
    getQueuedScriptCountForTests: () => number
  }
}

const internals = provider.__internals

type SpawnCall = {
  command: string
  args: string[]
  options: { timeout?: number; maxBuffer?: number; windowsHide?: boolean }
  stdin: string
  callback: (err: any, stdout?: string, stderr?: string) => void
}

function installMock(opts: {
  stdout?: string
  stderr?: string
  error?: any
  onSpawnError?: any
  onEnd?: (call: SpawnCall, data: string) => void
  manual?: boolean
} = {}) {
  const calls: SpawnCall[] = []
  internals.setExecFileForTests((command: string, args: string[], options: SpawnCall['options'], callback: SpawnCall['callback']) => {
    const call: SpawnCall = { command, args, options, stdin: '', callback }
    const child = {
      stdin: {
        on: () => {},
        end: (data?: any) => {
          call.stdin = data === undefined || data === null ? '' : String(data)
          if (opts.onEnd) {
            opts.onEnd(call, call.stdin)
            return
          }
          if (opts.manual || opts.onSpawnError) return
          if (opts.error) callback(opts.error, '', opts.stderr || '')
          else callback(null, opts.stdout === undefined ? '{"ok":true}\n' : opts.stdout, opts.stderr || '')
        },
      },
      on: (event: string, handler: (err: any) => void) => {
        if (event === 'error' && opts.onSpawnError) {
          setTimeout(() => handler(opts.onSpawnError), 0)
        }
      },
    }
    calls.push(call)
    return child
  })
  return calls
}

function makeJpeg(width: number, height: number) {
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 20
    data[i + 1] = 120
    data[i + 2] = 220
    data[i + 3] = 255
  }
  return jpeg.encode({ data, width, height }, 90).data
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  internals.setPlatformForTests('win32')
})

afterEach(() => {
  internals.resetExecFileForTests()
  internals.resetPlatformForTests()
})

describe('uia provider payload transport', () => {
  it('passes invoke payload over stdin and not argv', async () => {
    const calls = installMock({ stdout: '{"ok":true,"method":"invoke","delivery":"background"}\n' })
    const action = {
      action: 'setvalue',
      path: [{ control: 'Edit', name: 'Name' }],
      text: 'line1\nline2 "quoted" \\ backslash',
      hwnd: 123,
      backgroundOnly: true,
    }
    const result = await provider.invokeAction(action)
    expect(result).toEqual({ ok: true, method: 'invoke', delivery: 'background' })
    expect(calls).toHaveLength(1)
    expect(calls[0].command).toBe('powershell.exe')
    expect(calls[0].args.join(' ')).toContain('invoke-uia.ps1')
    expect(calls[0].args).not.toContain('-PayloadJson')
    expect(calls[0].args.join(' ')).not.toContain('line1')
    expect(JSON.parse(calls[0].stdin)).toEqual(action)
    expect(calls[0].options.timeout).toBe(15000)
    expect(calls[0].options.windowsHide).toBe(true)
  })

  it('actOnTree defaults returnTree and preserves overrides', async () => {
    const calls = installMock()
    await provider.actOnTree({ findName: 'Save', action: 'click' })
    expect(JSON.parse(calls[0].stdin)).toEqual({
      returnTree: true,
      findName: 'Save',
      action: 'click',
    })
    await provider.actOnTree({ findName: 'Save', action: 'click', returnTree: false })
    expect(JSON.parse(calls[1].stdin).returnTree).toBe(false)
  })

  it('rejects oversized payloads before spawning', async () => {
    const calls = installMock()
    const huge = { action: 'setvalue', text: 'x'.repeat(internals.MAX_PAYLOAD_BYTES + 100) }
    await expect(provider.invokeAction(huge)).rejects.toThrow(/payload_too_large/)
    expect(calls).toHaveLength(0)
    expect(internals.buildActionPayload({ a: 1 }, { returnTree: true })).toBe('{"returnTree":true,"a":1}')
  })
})

describe('uia provider parsing, errors and spawn limits', () => {
  it('surfaces parse errors and script failures with release of concurrency slots', async () => {
    installMock({ stdout: '' })
    await expect(provider.listWindows()).rejects.toThrow(/Empty automation output/)
    installMock({ stdout: 'not-json\n' })
    await expect(provider.listWindows()).rejects.toThrow(/Could not parse automation output/)
    installMock({ error: new Error('boom'), stderr: 'stderr detail' })
    await expect(provider.listWindows()).rejects.toThrow(/Automation script failed: stderr detail/)
    const killed = Object.assign(new Error('killed'), { killed: true })
    installMock({ error: killed })
    await expect(provider.listWindows()).rejects.toThrow(/Automation script failed: timed out after 20000ms/)
    expect(internals.getActiveScriptCountForTests()).toBe(0)

    installMock({ onSpawnError: new Error('spawn failed') })
    await expect(provider.listWindows()).rejects.toThrow(/Could not start automation: spawn failed/)
    await flush()
    expect(internals.getActiveScriptCountForTests()).toBe(0)
  })

  it('caps concurrent PowerShell spawns at two and drains the queue', async () => {
    const calls = installMock({ manual: true })
    const pending = [provider.listWindows(), provider.listWindows(), provider.listWindows()]
    await flush()
    expect(calls).toHaveLength(2)
    expect(internals.getActiveScriptCountForTests()).toBe(2)
    expect(internals.getQueuedScriptCountForTests()).toBe(1)

    calls[0].callback(null, '{"ok":true,"windows":[]}\n', '')
    await flush()
    expect(calls).toHaveLength(3)
    calls[1].callback(null, '{"ok":true,"windows":[]}\n', '')
    calls[2].callback(null, '{"ok":true,"windows":[]}\n', '')
    await expect(Promise.all(pending)).resolves.toHaveLength(3)
    await flush()
    expect(internals.getActiveScriptCountForTests()).toBe(0)
    expect(internals.getQueuedScriptCountForTests()).toBe(0)
  })

  it('validates window handles for dumpTree', async () => {
    const calls = installMock()
    expect(internals.normalizeWindowHandle(123)).toBe(123)
    expect(internals.normalizeWindowHandle(0, { allowOmitted: true })).toBe(0)
    expect(internals.normalizeWindowHandle(-1)).toBeNull()
    expect(internals.normalizeWindowHandle(1.5)).toBeNull()
    await expect(provider.dumpTree('active', -5)).rejects.toThrow(/invalid_payload/)
    await expect(provider.dumpTree('active', 1.5)).rejects.toThrow(/invalid_payload/)
    expect(calls).toHaveLength(0)
    await provider.dumpTree('desktop', 0)
    expect(calls[0].args.join(' ')).not.toContain('-Hwnd')
    await provider.dumpTree('active', '456')
    expect(calls[1].args[calls[1].args.indexOf('-Hwnd') + 1]).toBe('456')
  })
})

describe('uia provider captures', () => {
  it('returns final dimensions after downscaling window captures', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'momai-provider-cap-'))
    const dest = join(dir, 'shot.jpg')
    writeFileSync(dest, makeJpeg(16, 8))
    const calls = installMock({
      stdout: '{"ok":true,"path":"x","width":16,"height":8,"method":"printwindow"}\n',
    })
    try {
      const res = await provider.captureWindowToFile(99, dest, { maxWidth: 4, quality: 80 })
      expect(res.ok).toBe(true)
      expect(res.width).toBe(4)
      expect(res.height).toBe(2)
      expect(calls[0].args[calls[0].args.indexOf('-Hwnd') + 1]).toBe('99')
      const decoded = jpeg.decode(readFileSync(dest))
      expect(decoded.width).toBe(4)
      expect(decoded.height).toBe(2)
      expect(internals.downscaleBufferDetailed(makeJpeg(8, 4), 2, 80)).toMatchObject({ width: 2, height: 1 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('uses a private per-call temp directory and cleans it after data-url capture', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'momai-provider-cache-'))
    const prev = process.env.MOMAI_DESKTOP_CACHE_DIR
    process.env.MOMAI_DESKTOP_CACHE_DIR = cacheDir
    try {
      const sample = makeJpeg(16, 8)
      installMock({
        onEnd: (call) => {
          const outIdx = call.args.indexOf('-OutPath')
          if (outIdx >= 0) writeFileSync(call.args[outIdx + 1], sample)
          call.callback(null, '{"ok":true,"path":"x","width":16,"height":8,"method":"printwindow"}\n', '')
        },
      })
      const res = await provider.captureWindowDataUrl(99, { maxWidth: 4 })
      expect(res.ok).toBe(true)
      expect(res.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true)
      expect(res.width).toBe(4)
      expect(res.height).toBe(2)
      expect(readdirSync(cacheDir)).toEqual([])

      const first = await internals.createPrivateCaptureTarget()
      const second = await internals.createPrivateCaptureTarget()
      expect(first.dir).not.toBe(second.dir)
      expect(basename(first.dir).startsWith('capture-')).toBe(true)
      expect(basename(first.file)).toMatch(/^[0-9a-f-]{36}\.jpg$/)
      expect(internals.captureCacheRoot()).toBe(cacheDir)
    } finally {
      if (prev === undefined) delete process.env.MOMAI_DESKTOP_CACHE_DIR
      else process.env.MOMAI_DESKTOP_CACHE_DIR = prev
      rmSync(cacheDir, { recursive: true, force: true })
    }
  })
})
