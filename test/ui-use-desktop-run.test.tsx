// @vitest-environment jsdom
/**
 * Regression tests for useDesktopRun races (UI-02): a slow response for a
 * previous run must never overwrite the current run, changing the run id
 * clears the stale record immediately, and failures surface as error
 * state instead of looking like an empty run.
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDesktopRun } from '../src/hooks/useDesktopRun'
import type { DesktopRunDetail } from '../src/services/desktop-api'
import { renderUi, type RenderedUi } from './ui-render'

vi.mock('../src/services/desktop-api', () => ({
  getRun: vi.fn(),
  listRuns: vi.fn(),
  stopRun: vi.fn(),
  subscribeToRunEvents: vi.fn(() => () => {}),
}))

import { getRun } from '../src/services/desktop-api'

const getRunMock = vi.mocked(getRun)

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function detail(id: string): DesktopRunDetail {
  return { id, objective: `goal-${id}`, status: 'active', totalSteps: 1, updatedAt: '', steps: [] }
}

function Harness({ id }: { id: string | null }) {
  const { run, loading, error } = useDesktopRun(id)
  const state = run ? `${run.id}:${run.status}` : loading ? 'loading' : 'empty'
  return (
    <div data-testid="state">
      {state}|{error ?? ''}
    </div>
  )
}

let rendered: RenderedUi | null = null

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  rendered?.unmount()
  rendered = null
})

describe('useDesktopRun', () => {
  it('ignores a late response for a previous run (out-of-order polls)', async () => {
    const slowA = deferred<DesktopRunDetail | null>()
    const fastB = deferred<DesktopRunDetail | null>()
    getRunMock.mockImplementation((id?: string) => (id === 'run-a' ? slowA.promise : fastB.promise))

    rendered = renderUi(<Harness id="run-a" />)
    expect(rendered.container.textContent).toContain('loading|')

    rendered.rerender(<Harness id="run-b" />)
    // Cleared immediately on id change: no stale run-a record.
    expect(rendered.container.textContent).toContain('loading|')
    expect(rendered.container.textContent).not.toContain('run-a')

    await act(async () => {
      fastB.resolve(detail('run-b'))
    })
    expect(rendered.container.textContent).toContain('run-b:active|')

    await act(async () => {
      slowA.resolve(detail('run-a'))
    })
    // The older run-a response arrived last but must not win.
    expect(rendered.container.textContent).toContain('run-b:active|')
    expect(rendered.container.textContent).not.toContain('run-a:active')
  })

  it('fetches nothing and reports empty for a null run id', () => {
    rendered = renderUi(<Harness id={null} />)
    expect(getRunMock).not.toHaveBeenCalled()
    expect(rendered.container.textContent).toContain('empty|')
  })

  it('exposes fetch failures as error state, distinct from empty', async () => {
    getRunMock.mockRejectedValueOnce(new Error('boom'))
    rendered = renderUi(<Harness id="run-x" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(rendered.container.textContent).toContain('empty|boom')
  })
})
