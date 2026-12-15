// @vitest-environment jsdom
/**
 * Page integration (UI-06/UI-08/UI-15): the manifest sidebar icon is
 * sanitized before inlining, section headings keep order under the h1,
 * and opening/closing a settings section moves and returns focus.
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MomAIDesktopPage from '../src/page'
import { click, renderUi, type RenderedUi } from './ui-render'

vi.mock('../src/services/desktop-api', () => ({
  getRun: vi.fn(async () => null),
  listRuns: vi.fn(async () => []),
  stopRun: vi.fn(async () => true),
  readSettings: vi.fn(async () => ({
    allowedApps: [],
    recordVisuals: true,
    maxSteps: 50,
    maxRunMinutes: 10,
    safeStop: true,
  })),
  writeSettings: vi.fn(async () => ({
    allowedApps: [],
    recordVisuals: true,
    maxSteps: 50,
    maxRunMinutes: 10,
    safeStop: true,
  })),
  getFrames: vi.fn(async () => ({ frames: [], truncated: false, total: 0 })),
  subscribeToRunEvents: vi.fn(() => () => {}),
}))

let rendered: RenderedUi | null = null

beforeEach(() => {
  ;(globalThis as Record<string, unknown>).__momaiSdkMock = {
    registry: { registerRenderer: vi.fn() },
    events: { subscribe: vi.fn(() => () => {}) },
    api: { post: vi.fn(async () => ({ ok: true, data: {} })) },
  }
})

afterEach(() => {
  rendered?.unmount()
  rendered = null
  delete (globalThis as Record<string, unknown>).__momaiSdkMock
})

describe('MomAIDesktopPage', () => {
  it('sanitizes a malicious sidebar icon and keeps heading order', () => {
    rendered = renderUi(
      <MomAIDesktopPage
        isActive
        manifest={{
          name: 'MomAI Desktop',
          sidebar_icon: '<svg onload="alert(1)"><circle cx="5" cy="5" r="4"/></svg>',
        }}
      />
    )
    const html = rendered.container.innerHTML
    expect(html).not.toContain('onload')
    expect(html).not.toContain('alert')
    expect(html).toContain('<circle')

    const levels = Array.from(rendered.container.querySelectorAll('h1, h2, h3')).map((h) => h.tagName)
    expect(levels).toContain('H1')
    expect(levels).toContain('H2')
    expect(levels).not.toContain('H3')
  })

  it('moves focus to the settings heading on open and back to the opener on close', async () => {
    rendered = renderUi(<MomAIDesktopPage isActive manifest={{ name: 'MomAI Desktop' }} />)
    const opener = Array.from(rendered.container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Open Limits')
    )
    if (!opener) throw new Error('limits opener not found')
    click(opener)

    const heading = rendered.container.querySelector('h1')
    expect(heading?.textContent).toBe('Limits')
    expect(document.activeElement).toBe(heading)

    const back = Array.from(rendered.container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Back')
    )
    if (!back) throw new Error('back button not found')
    await act(async () => {
      back.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await Promise.resolve()
    })
    // The overview remounts on close, so focus lands on the recreated
    // opener button (same node identity is impossible after remount).
    expect((document.activeElement as HTMLElement | null)?.dataset?.controlsView).toBe('limits')
  })
})
