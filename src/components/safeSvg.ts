/**
 * Sanitizer for host-supplied inline SVG (manifest sidebar icon).
 *
 * The icon arrives as a string and was guarded only by a `<svg` prefix
 * check, which lets payloads such as `<svg onload=...>` through. This
 * parses the markup and allowlists tags and attributes: scripts, event
 * handlers, external references and style-based URLs are stripped before
 * anything reaches `dangerouslySetInnerHTML`.
 */

const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'title',
  'desc',
  'use',
  'symbol',
])

const SAFE_URL = /^(#[-\w]+|data:image\/(?:png|jpe?g|gif|webp);|https?:\/\/)/i

function isSafeAttributeValue(name: string, value: string): boolean {
  const lowerName = name.toLowerCase()
  if (lowerName.startsWith('on')) return false
  if (lowerName === 'href' || lowerName === 'xlink:href' || lowerName === 'src') {
    return SAFE_URL.test(value.trim())
  }
  if (lowerName === 'style') {
    const lower = value.toLowerCase()
    return !lower.includes('url(') && !lower.includes('expression(') && !lower.includes('javascript:')
  }
  return true
}

function sanitizeElement(element: Element): void {
  for (const attribute of Array.from(element.attributes)) {
    if (!isSafeAttributeValue(attribute.name, attribute.value)) {
      element.removeAttribute(attribute.name)
    }
  }
  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === 1) {
      const childElement = child as Element
      if (!ALLOWED_TAGS.has(childElement.tagName.toLowerCase())) {
        childElement.remove()
      } else {
        sanitizeElement(childElement)
      }
    } else if (child.nodeType === 3) {
      // Text is only meaningful inside <title>/<desc>; drop stray text
      // nodes elsewhere so injected markup cannot smuggle content.
      const parent = (child.parentNode as Element | null)?.tagName.toLowerCase()
      if (parent !== 'title' && parent !== 'desc') child.remove()
    } else {
      child.remove()
    }
  }
}

/**
 * Returns a sanitized SVG string, or '' when the input is not a safe,
 * parseable inline SVG document.
 */
export function sanitizeInlineSvg(value: unknown): string {
  if (typeof value !== 'string') return ''
  const markup = value.trim()
  if (!markup.toLowerCase().startsWith('<svg')) return ''
  if (typeof DOMParser === 'undefined') return ''
  try {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml')
    const root = doc.documentElement
    if (!root || root.tagName.toLowerCase() !== 'svg') return ''
    if (doc.querySelector('parsererror')) return ''
    sanitizeElement(root)
    return new XMLSerializer().serializeToString(root)
  } catch {
    return ''
  }
}
