import { describe, it, expect, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { spawn } = require('node:child_process') as { spawn: (...args: any[]) => any }
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workerPath = path.join(repoRoot, 'worker.ts')

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* best effort cleanup */
    }
  }
})

function createFakeRuntimeDir(markerPath = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-worker-test-'))
  tempDirs.push(dir)
  const code = `
const fs = require('node:fs')
const MARKER = ${JSON.stringify(markerPath)}
if (MARKER && fs.existsSync(MARKER)) throw new Error('broken runtime reload')
let count = 0
let active = 0
let maxActive = 0
module.exports = {
  tools: [{ name: 'noop' }],
  async execute(input) {
    const args = input.args || {}
    if (args.fail) throw new Error('boom')
    if (args.slow) {
      active++
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, Number(args.slow)))
      active--
    }
    count++
    return {
      tool: input.toolName,
      instruction: JSON.stringify({
        count,
        maxActive,
        extensionId: input.momai && input.momai.storage && input.momai.storage.storageDir,
      }),
    }
  },
}
`
  fs.writeFileSync(path.join(dir, 'runtime.ts'), code, 'utf8')
  return dir
}

type HarnessOpts = {
  storageDelayMs?: number
  markerPath?: string
  skillId?: string
}

function createHarness(dir: string, opts: HarnessOpts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-worker-data-'))
  tempDirs.push(dataDir)
  const child: any = spawn(
    process.execPath,
    [workerPath, opts.skillId || 'test-ext', dir],
    {
      cwd: repoRoot,
      env: {
        ...process.env,
        MOMAI_DATA_DIR: dataDir,
        WORKER_TEST_MARKER: opts.markerPath || '',
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    }
  )

  const events: string[] = []
  const logs: string[] = []
  const persistedEvents: Array<{ type: string; eventType?: string; data?: any }> = []
  const storageRequests: any[] = []
  const pending = new Map<string, { resolve: (v: any) => void; reject: (e: any) => void }>()
  let seq = 0
  let stderr = ''

  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk)
  })

  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`worker did not become ready: ${stderr}`)), 8000)
    const onMessage = (raw: any) => {
      const msg = raw
      if (!msg || typeof msg !== 'object') return
      if (msg.type === 'ready') {
        events.push('ready')
        clearTimeout(timer)
        resolve()
        return
      }
      if (msg.type === 'init_error') {
        events.push('init_error')
        clearTimeout(timer)
        reject(new Error(`init_error: ${msg.error}`))
        return
      }
      if (msg.type === 'log') {
        logs.push(String(msg.message || ''))
        return
      }
      if (msg.type === 'event') {
        persistedEvents.push(msg)
        return
      }
      if (msg.type === 'storage-request') {
        events.push('storage-request:' + msg.method)
        storageRequests.push(msg)
        const reply = () => {
          events.push('storage-response:' + msg.method)
          try {
            child.send?.({
              type: 'storage-response',
              requestId: msg.requestId,
              result: { ok: true, value: msg.method === 'storage.get' ? null : undefined },
            })
          } catch {
            /* worker closed */
          }
        }
        if (opts.storageDelayMs) setTimeout(reply, opts.storageDelayMs)
        else reply()
        return
      }
      if (msg.type === 'response') {
        const entry = pending.get(msg.requestId)
        if (!entry) return
        pending.delete(msg.requestId)
        entry.resolve(msg.result)
      }
    }
    child.on('message', onMessage)
    child.once('exit', (code) => {
      if (code && !events.includes('ready')) {
        clearTimeout(timer)
        reject(new Error(`worker exited early (${code}): ${stderr}`))
      }
    })
  })

  function execute(payload: Record<string, unknown>, reset?: boolean): Promise<any> {
    const requestId = `req-${++seq}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId)
        reject(new Error(`execute timeout: ${JSON.stringify(payload)} logs=${logs.join(' | ')} stderr=${stderr}`))
      }, 8000)
      pending.set(requestId, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })
      child.send?.({
        type: 'execute',
        requestId,
        payload,
        ...(reset === undefined ? {} : { reset }),
      })
    })
  }

  async function close() {
    if (child.exitCode !== null) return
    try {
      child.send?.({ type: 'shutdown' })
    } catch {
      /* already gone */
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        resolve()
      }, 2000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  return { child, events, logs, persistedEvents, storageRequests, ready, execute, close, dataDir }
}

function parseInstruction(result: any) {
  return JSON.parse(String(result.instruction || '{}'))
}

describe('worker lifecycle and protocol', () => {
  it('awaits legacy migration before announcing ready', async () => {
    const dir = createFakeRuntimeDir()
    const harness = createHarness(dir, { storageDelayMs: 60 })
    try {
      await harness.ready
      const requestIndex = harness.events.findIndex((event) => event.startsWith('storage-request:'))
      const responseIndex = harness.events.findIndex((event) => event.startsWith('storage-response:'))
      const readyIndex = harness.events.indexOf('ready')
      expect(requestIndex).toBeGreaterThanOrEqual(0)
      expect(responseIndex).toBeGreaterThan(requestIndex)
      expect(readyIndex).toBeGreaterThan(responseIndex)
      expect(harness.storageRequests[0]).toMatchObject({ method: 'storage.get', extensionId: 'test-ext' })
      const first = await harness.execute({ toolName: 'noop', args: {} }, false)
      const parsed = parseInstruction(first)
      expect(parsed.extensionId).toContain(path.join('extensions', 'test-ext'))
    } finally {
      await harness.close()
    }
  })

  it('preserves runtime state on reset:false, reloads otherwise, and serializes executes', async () => {
    const dir = createFakeRuntimeDir()
    const harness = createHarness(dir)
    try {
      await harness.ready
      const first = await harness.execute({ toolName: 'noop', args: {} }, false)
      expect(parseInstruction(first).count).toBe(1)
      const second = await harness.execute({ toolName: 'noop', args: {} }, false)
      expect(parseInstruction(second).count).toBe(2)

      const beforeReload = await harness.execute({ toolName: 'noop', args: {} })
      expect(parseInstruction(beforeReload).count).toBe(3)
      const afterReload = await harness.execute({ toolName: 'noop', args: {} }, false)
      expect(parseInstruction(afterReload).count).toBe(1)

      const slowA = harness.execute({ toolName: 'noop', args: { slow: 80 } }, false)
      const slowB = harness.execute({ toolName: 'noop', args: { slow: 80 } }, false)
      const [a, b] = await Promise.all([slowA, slowB])
      expect(parseInstruction(a).maxActive).toBe(1)
      expect(parseInstruction(b).maxActive).toBe(1)
      expect(parseInstruction(a).count).toBe(2)
      expect(parseInstruction(b).count).toBe(3)
    } finally {
      await harness.close()
    }
  })

  it('returns ok:false with error and instruction compatibility when execute throws', async () => {
    const dir = createFakeRuntimeDir()
    const harness = createHarness(dir)
    try {
      await harness.ready
      const result = await harness.execute({ toolName: 'noop', args: { fail: true } }, false)
      expect(result.ok).toBe(false)
      expect(result.error).toContain('boom')
      expect(result.tool).toBe('noop')
      expect(result.instruction).toContain('Desktop worker error')
      expect(result.instruction).toContain('boom')
    } finally {
      await harness.close()
    }
  })

  it('lets desktop_stop_run bypass the execute queue', async () => {
    const dir = createFakeRuntimeDir()
    const harness = createHarness(dir)
    try {
      await harness.ready
      const order: string[] = []
      const slow = harness.execute({ toolName: 'noop', args: { slow: 180 } }, false).then((res) => {
        order.push('slow')
        return res
      })
      await new Promise((resolve) => setTimeout(resolve, 30))
      const stop = harness.execute({ toolName: 'desktop_stop_run', args: { slow: 5 } }, false).then((res) => {
        order.push('stop')
        return res
      })
      await Promise.all([slow, stop])
      expect(order).toEqual(['stop', 'slow'])
    } finally {
      await harness.close()
    }
  })

  it('keeps runtime null after a failed reload and retries on the next execute', async () => {
    const markerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-worker-marker-'))
    tempDirs.push(markerDir)
    const markerPath = path.join(markerDir, 'broken.flag')
    const dir = createFakeRuntimeDir(markerPath)
    const harness = createHarness(dir, { markerPath })
    try {
      await harness.ready
      const first = await harness.execute({ toolName: 'noop', args: {} }, false)
      expect(parseInstruction(first).count).toBe(1)

      fs.writeFileSync(markerPath, 'broken', 'utf8')
      const beforeFailure = await harness.execute({ toolName: 'noop', args: {} })
      expect(parseInstruction(beforeFailure).count).toBe(2)
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(harness.logs.some((line) => /Runtime reload failed/.test(line))).toBe(true)

      const failed = await harness.execute({ toolName: 'noop', args: {} }, false)
      expect(failed.ok).toBe(false)
      expect(failed.error).toContain('broken runtime reload')

      fs.rmSync(markerPath, { force: true })
      const recovered = await harness.execute({ toolName: 'noop', args: {} }, false)
      expect(recovered.ok).not.toBe(false)
      expect(parseInstruction(recovered).count).toBe(1)
    } finally {
      await harness.close()
    }
  })

  it('rejects an extension id that escapes its storage directory', async () => {
    const dir = createFakeRuntimeDir()
    const harness = createHarness(dir, { skillId: '../evil' })
    try {
      await expect(harness.ready).rejects.toThrow(/Invalid skill id/)
    } finally {
      await harness.close()
    }
  })
})
