// @vitest-environment jsdom
/**
 * Playback preservation (UI-04): same-run frame refreshes keep the
 * selected frame and paused state; only a run change resets. Duplicate
 * timestamps are deduped. Prev/next controls carry localized labels.
 */
import { afterEach, describe, expect, it } from 'vitest'
import RunReplay from '../src/components/RunReplay'
import type { ReplayFrame } from '../src/services/desktop-api'
import { click, findButton, renderUi, type RenderedUi } from './ui-render'

function frame(ts: string, label: string): ReplayFrame {
  return { kind: 'image', label, subtitle: '', ts, dataUrl: `data:image/png;base64,${ts}` }
}

let rendered: RenderedUi | null = null

afterEach(() => {
  rendered?.unmount()
  rendered = null
})

function mainAlt(container: HTMLElement): string {
  const img = container.querySelector('img')
  if (!img) throw new Error('no image rendered')
  return img.getAttribute('alt') ?? ''
}

function playButtonText(container: HTMLElement): string {
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
  const found = buttons.find((b) => b.getAttribute('aria-pressed') !== null)
  if (!found) throw new Error('play/pause button not found')
  return found.textContent?.trim() ?? ''
}

describe('RunReplay playback', () => {
  it('preserves selection and pause across same-run refreshes, resets on run change', () => {
    const v1 = [frame('t1', 'first'), frame('t2', 'second'), frame('t3', 'third')]
    rendered = renderUi(<RunReplay frames={v1} runId="run-1" />)
    expect(mainAlt(rendered.container)).toBe('first')

    // Move to the second frame; manual navigation pauses autoplay.
    click(findButton(rendered.container, 'Next step'))
    expect(mainAlt(rendered.container)).toBe('second')
    expect(playButtonText(rendered.container)).toBe('Play')

    // Same run, refreshed list (appended frame): selection and pause kept.
    const v2 = [...v1, frame('t4', 'fourth')]
    rendered.rerender(<RunReplay frames={v2} runId="run-1" />)
    expect(mainAlt(rendered.container)).toBe('second')
    expect(playButtonText(rendered.container)).toBe('Play')

    // New run: resets to the first frame and playing state.
    const other = [frame('u1', 'other-first'), frame('u2', 'other-second')]
    rendered.rerender(<RunReplay frames={other} runId="run-2" />)
    expect(mainAlt(rendered.container)).toBe('other-first')
    expect(playButtonText(rendered.container)).toBe('Pause')
  })

  it('dedupes frames by timestamp', () => {
    const dupes = [frame('t1', 'first'), frame('t1', 'first-copy'), frame('t2', 'second')]
    rendered = renderUi(<RunReplay frames={dupes} runId="run-1" />)
    expect(rendered.container.textContent).toContain('1/2')
    click(findButton(rendered.container, 'Next step'))
    expect(mainAlt(rendered.container)).toBe('second')
  })

  it('labels prev/next controls for assistive tech', () => {
    rendered = renderUi(<RunReplay frames={[frame('t1', 'first'), frame('t2', 'second')]} runId="run-1" />)
    expect(findButton(rendered.container, 'Previous step')).toBeTruthy()
    expect(findButton(rendered.container, 'Next step')).toBeTruthy()
  })
})
