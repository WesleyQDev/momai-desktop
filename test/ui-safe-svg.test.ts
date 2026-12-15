// @vitest-environment jsdom
/**
 * Inline SVG sanitizer (UI-06): host-supplied sidebar icons are parsed and
 * allowlisted; event handlers, scripts and unsafe references never reach
 * dangerouslySetInnerHTML.
 */
import { describe, expect, it } from 'vitest'
import { sanitizeInlineSvg } from '../src/components/safeSvg'

describe('sanitizeInlineSvg', () => {
  it('keeps a plain shape icon intact', () => {
    const out = sanitizeInlineSvg('<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>')
    expect(out).toContain('<svg')
    expect(out).toContain('<path')
  })

  it('strips event handlers such as onload', () => {
    const out = sanitizeInlineSvg('<svg onload="alert(1)"><circle cx="5" cy="5" r="4"/></svg>')
    expect(out).toContain('<circle')
    expect(out).not.toContain('onload')
    expect(out).not.toContain('alert')
  })

  it('removes script elements and javascript: hrefs', () => {
    const out = sanitizeInlineSvg(
      '<svg><script>alert(1)</script><a href="javascript:alert(1)"><path d="M0 0h4v4H0z"/></a></svg>'
    )
    expect(out).not.toContain('script')
    expect(out).not.toContain('alert')
    expect(out).not.toContain('javascript:')
  })

  it('strips style URLs', () => {
    const out = sanitizeInlineSvg('<svg><path style="fill:url(evil)" d="M0 0h4v4H0z"/></svg>')
    expect(out).toContain('<path')
    expect(out).not.toContain('url(')
  })

  it('rejects non-SVG input', () => {
    expect(sanitizeInlineSvg('<div>hi</div>')).toBe('')
    expect(sanitizeInlineSvg(null)).toBe('')
    expect(sanitizeInlineSvg(42)).toBe('')
    expect(sanitizeInlineSvg('')).toBe('')
  })
})
