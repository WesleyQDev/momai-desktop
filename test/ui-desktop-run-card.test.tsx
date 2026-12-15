// @vitest-environment jsdom
/**
 * Chat run card (UI-10/UI-18): the screenshot is a real labeled button
 * (not a clickable div) and autoplay is gated on reduced-motion.
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DesktopRunCard from '../src/components/DesktopRunCard'
import { getFrames, type ReplayFrame } from '../src/services/desktop-api'
import { renderUi, type RenderedUi } from './ui-render'

vi.mock('../src/services/desktop-api', () => ({
  getFrames: vi.fn(),
}))

const getFramesMock = vi.mocked(getFrames)

function frame(label: string): ReplayFrame {
  return { kind: 'image', label, subtitle: '', ts: label, dataUrl: 'data:image/png;base64,AA==' }
}

let rendered: RenderedUi | null = null
const originalMatchMedia = window.matchMedia

function stubReducedMotion(reduced: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches: reduced,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  })) as typeof window.matchMedia
}

beforeEach(() => {
  vi.useFakeTimers()
  getFramesMock.mockResolvedValue({ frames: [frame('one'), frame('two')], truncated: false, total: 2 })
})

afterEach(() => {
  rendered?.unmount()
  rendered = null
  window.matchMedia = originalMatchMedia
  vi.useRealTimers()
})

function mainAlt(container: HTMLElement): string {
  return container.querySelector('img')?.getAttribute('alt') ?? ''
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms)
  })
}

describe('DesktopRunCard', () => {
  it('renders the screenshot as a labeled button and autoplays when motion is allowed', async () => {
    stubReducedMotion(false)
    rendered = renderUi(<DesktopRunCard data={{ runId: 'run-1', status: 'done', objective: 'Goal' }} />)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const button = rendered.container.querySelector('button')
    expect(button?.getAttribute('aria-label')).toBe('View step by step: Goal')
    expect(mainAlt(rendered.container)).toBe('one')
    await advance(1600)
    expect(mainAlt(rendered.container)).toBe('two')
  })

  it('does not autoplay under prefers-reduced-motion', async () => {
    stubReducedMotion(true)
    rendered = renderUi(<DesktopRunCard data={{ runId: 'run-1', status: 'done', objective: 'Goal' }} />)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    await advance(3200)
    expect(mainAlt(rendered.container)).toBe('one')
  })
})
