import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

// ipc-storage.ts is CJS like worker.ts, loaded with native require.
const require = createRequire(import.meta.url)
const { createIpcDesktopStorage, resolveExtensionId } = require('../ipc-storage.ts') as {
  createIpcDesktopStorage: (opts: {
    send: (msg: unknown) => void
    onResponse: (fn: (msg: { type?: string; requestId?: string; result?: { ok?: boolean; value?: unknown; error?: string; errorCode?: string } }) => void) => void
    storageDir: string
    timeoutMs?: number
    maxPending?: number
    extensionId?: string
  }) => {
    storage: {
      get: (key: string) => Promise<unknown>
      set: (key: string, value: unknown) => Promise<void>
    }
    shutdown: (reason?: string) => void
    pendingCount: () => number
  }
  resolveExtensionId: (value: unknown, fallback?: string) => string
}

type ResponseMsg = { type?: string; requestId?: string; result?: { ok?: boolean; value?: unknown; error?: string; errorCode?: string } }

function makeBridge(opts: { timeoutMs?: number; maxPending?: number; extensionId?: string; storageDir?: string } = {}) {
  const sent: Array<{ type?: string; method?: string; args?: unknown[]; requestId?: string; extensionId?: string }> = []
  const holder: { current: ((msg: ResponseMsg) => void) | null } = { current: null }
  const bridge = createIpcDesktopStorage({
    send: (msg: unknown) => {
      sent.push(msg as { type?: string; method?: string; args?: unknown[]; requestId?: string; extensionId?: string })
    },
    onResponse: (fn: (msg: ResponseMsg) => void) => {
      holder.current = fn
    },
    storageDir: opts.storageDir || '/tmp/desktop-display-only',
    timeoutMs: opts.timeoutMs,
    maxPending: opts.maxPending,
    extensionId: opts.extensionId,
  })
  return { bridge, sent, holder }
}

describe('desktop worker storage uses host SQLite via IPC', () => {
  it('routes get/set through storage-request instead of shared JSON files', async () => {
    const { bridge, sent, holder } = makeBridge()

    const pendingGet = bridge.storage.get('desktop-settings')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ type: 'storage-request', method: 'storage.get' })
    expect(Array.isArray(sent[0].args)).toBe(true)
    expect(sent[0].args?.[0]).toBe('desktop-settings')

    holder.current?.({
      type: 'storage-response',
      requestId: sent[0].requestId,
      result: { ok: true, value: { backgroundOnly: true } }
    })
    await expect(pendingGet).resolves.toEqual({ backgroundOnly: true })

    sent.length = 0
    const pendingSet = bridge.storage.set('desktop-settings', { backgroundOnly: false })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ type: 'storage-request', method: 'storage.set' })

    holder.current?.({
      type: 'storage-response',
      requestId: sent[0].requestId,
      result: { ok: true, value: undefined }
    })
    await expect(pendingSet).resolves.toBeUndefined()
  })

  it('passes the effective extension id on every storage request', async () => {
    const { bridge, sent } = makeBridge({ extensionId: 'dev-momai-desktop' })
    const pending = bridge.storage.get('desktop-settings')
    expect(sent[0].extensionId).toBe('dev-momai-desktop')
    bridge.shutdown()
    await expect(pending).rejects.toMatchObject({ code: 'storage_shutdown' })
  })

  it('rejects timeouts with a coded storage error', async () => {
    const { bridge } = makeBridge({ timeoutMs: 15 })
    await expect(bridge.storage.get('desktop-settings')).rejects.toMatchObject({
      code: 'storage_timeout',
      errorCode: 'storage_timeout',
    })
    expect(bridge.pendingCount()).toBe(0)
  })

  it('rejects responses that do not explicitly report ok:true', async () => {
    const { bridge, sent, holder } = makeBridge()
    const missingOk = bridge.storage.get('desktop-settings')
    holder.current?.({
      type: 'storage-response',
      requestId: sent[0].requestId,
      result: { value: { stale: true } },
    })
    await expect(missingOk).rejects.toMatchObject({ code: 'storage_error' })

    const noResult = bridge.storage.get('desktop-settings')
    holder.current?.({
      type: 'storage-response',
      requestId: sent[1].requestId,
      result: undefined,
    })
    await expect(noResult).rejects.toMatchObject({ code: 'storage_malformed' })
  })

  it('propagates host error codes on ok:false responses', async () => {
    const { bridge, sent, holder } = makeBridge()
    const pending = bridge.storage.get('desktop-settings')
    holder.current?.({
      type: 'storage-response',
      requestId: sent[0].requestId,
      result: { ok: false, errorCode: 'permission_denied', error: 'denied' },
    })
    await expect(pending).rejects.toMatchObject({ code: 'permission_denied', errorCode: 'permission_denied' })
  })

  it('rejects pending requests on shutdown and refuses new ones', async () => {
    const { bridge } = makeBridge()
    const pending = bridge.storage.get('a')
    const second = bridge.storage.set('b', 1)
    expect(bridge.pendingCount()).toBe(2)
    bridge.shutdown('worker stopping')
    await expect(pending).rejects.toMatchObject({ code: 'storage_shutdown' })
    await expect(second).rejects.toMatchObject({ code: 'storage_shutdown' })
    expect(bridge.pendingCount()).toBe(0)
    await expect(bridge.storage.get('c')).rejects.toMatchObject({ code: 'storage_shutdown' })
  })

  it('caps the number of in-flight requests', async () => {
    const { bridge } = makeBridge({ maxPending: 1 })
    const first = bridge.storage.get('a')
    await expect(bridge.storage.get('b')).rejects.toMatchObject({ code: 'storage_busy' })
    bridge.shutdown()
    await expect(first).rejects.toMatchObject({ code: 'storage_shutdown' })
  })
})

describe('resolveExtensionId', () => {
  it('accepts single safe path segments and defaults missing values', () => {
    expect(resolveExtensionId('momai-desktop')).toBe('momai-desktop')
    expect(resolveExtensionId('dev.ext-1')).toBe('dev.ext-1')
    expect(resolveExtensionId(undefined)).toBe('momai-desktop')
    expect(resolveExtensionId('')).toBe('momai-desktop')
  })

  it('rejects path traversal and separators', () => {
    for (const bad of ['..', '.', '../evil', 'a/b', 'a\\b', 'a\0b']) {
      expect(() => resolveExtensionId(bad)).toThrow()
    }
  })
})
