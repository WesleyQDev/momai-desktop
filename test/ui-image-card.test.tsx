// @vitest-environment jsdom
/**
 * Image dialog accessibility (UI-07/UI-08): localized labels, autofocus on
 * open, Esc closes and focus returns to the thumbnail, body scroll locks.
 */
import { act } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import ImageCard from '../src/components/ImageCard'
import { click, findButton, renderUi, type RenderedUi } from './ui-render'

let rendered: RenderedUi | null = null

afterEach(() => {
  rendered?.unmount()
  rendered = null
  document.body.style.overflow = ''
})

describe('ImageCard full view', () => {
  it('opens a localized modal, traps initial focus, closes on Esc and returns focus', () => {
    rendered = renderUi(
      <ImageCard data={{ images: [{ url: 'data:image/png;base64,AA==', label: 'Shot one' }] }} />
    )
    const thumb = findButton(rendered.container, 'Shot one')
    click(thumb)

    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog).toBeTruthy()
    expect(dialog?.getAttribute('aria-label')).toBe('Shot one')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')

    const close = findButton(document.body, 'Close')
    expect(document.activeElement).toBe(close)
    expect(document.body.style.overflow).toBe('hidden')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe(thumb)
  })

  it('falls back to localized image labels when the print has no label', () => {
    rendered = renderUi(<ImageCard data={{ images: [{ url: 'data:image/png;base64,AA==' }] }} />)
    click(findButton(rendered.container, 'View full size'))
    const dialog = document.querySelector('[role="dialog"]')
    expect(dialog?.getAttribute('aria-label')).toBe('Image')
    expect(findButton(document.body, 'Close')).toBeTruthy()
  })
})
