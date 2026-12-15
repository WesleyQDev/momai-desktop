/**
 * Desktop API client contracts (UI-12/UI-13/UI-19): failures throw instead
 * of masquerading as empty results, dead detail fields are gone, both
 * frames envelopes parse, and event subscriptions never leak.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DesktopApiError,
  getFrames,
  getRun,
  listRuns,
  parseFramesPayload,
  subscribeToRunEvents,
} from '../src/services/desktop-api'

type PostFn = (path: string, body?: unknown) => Promise<unknown>

interface MockSdk {
  api: { post: PostFn }
  events: { subscribe: (type: string, handler: (data: unknown) => void) => () => void }
}

let post: PostFn
let offCalls: string[] = []
let subscribeImpl: MockSdk['events']['subscribe'] | null = null

function installSdk(): void {
  const sdk: MockSdk = {
    api: { post: (...args) => post(...args) },
    events: {
      subscribe: (type, handler) => {
        if (subscribeImpl) return subscribeImpl(type, handler)
        return () => {
          offCalls.push(type)
        }
      },
    },
  }
  ;(globalThis as Record<string, unknown>).__momaiSdkMock = sdk
}

beforeEach(() => {
  offCalls = []
  subscribeImpl = null
  post = vi.fn(async () => ({ ok: true, data: {} }))
  installSdk()
})

afterEach(() => {
  delete (globalThis as Record<string, unknown>).__momaiSdkMock
})

const FRAME = { kind: 'image', label: 'step', subtitle: 'app', ts: 't1', dataUrl: 'data:x' }

describe('frames envelope', () => {
  it('reads top-level frames fields (current worker shape)', async () => {
    post = async () => ({
      ok: true,
      data: { frames: [FRAME], framesTruncated: true, framesTotal: 9 },
    })
    const result = await getFrames('run-1')
    expect(result.frames).toHaveLength(1)
    expect(result.truncated).toBe(true)
    expect(result.total).toBe(9)
  })

  it('reads the instruction-wrapped shape defensively', async () => {
    post = async () => ({
      ok: true,
      data: {
        instruction: JSON.stringify({ frames: [FRAME], truncated: true, total: 4 }),
      },
    })
    const result = await getFrames('run-1')
    expect(result.truncated).toBe(true)
    expect(result.total).toBe(4)
  })

  it('throws on HTTP failure instead of returning empty frames', async () => {
    post = async () => ({ ok: false, error: 'boom', errorCode: 'E_BOOM' })
    await expect(getFrames('run-1')).rejects.toBeInstanceOf(DesktopApiError)
  })

  it('parseFramesPayload tolerates junk', () => {
    expect(parseFramesPayload(null)).toEqual({ frames: [], truncated: false, total: 0 })
    expect(parseFramesPayload({ frames: 'nope' }).frames).toEqual([])
  })
})

describe('run routes', () => {
  it('getRun returns no dead detail fields', async () => {
    post = async () => ({
      ok: true,
      data: {
        instruction: JSON.stringify({
          runId: 'run-1',
          objective: 'goal',
          status: 'done',
          totalSteps: 2,
          updatedAt: '2026-01-01T00:00:00.000Z',
          steps: [{ ts: 't', kind: 'action', label: 'did' }],
        }),
      },
    })
    const detail = await getRun('run-1')
    expect(detail?.id).toBe('run-1')
    expect(detail).not.toHaveProperty('currentStep')
    expect(detail).not.toHaveProperty('lastAction')
    expect(detail).not.toHaveProperty('snapshotId')
  })

  it('listRuns throws on failure (not conflated with an empty history)', async () => {
    post = async () => ({ ok: false, error: 'down' })
    await expect(listRuns()).rejects.toBeInstanceOf(DesktopApiError)
  })
})

describe('subscriptions', () => {
  it('unsubscribes the first channel even when the second subscribe throws', () => {
    subscribeImpl = (type) => {
      if (type === 'desktop_run_finished') throw new Error('no channel')
      return () => {
        offCalls.push(type)
      }
    }
    const off = subscribeToRunEvents(() => {})
    off()
    expect(offCalls).toEqual(['desktop_run_step'])
  })

  it('unsubscribes both channels on cleanup', () => {
    const off = subscribeToRunEvents(() => {})
    off()
    expect(offCalls).toEqual(['desktop_run_step', 'desktop_run_finished'])
  })
})
