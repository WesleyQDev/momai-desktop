/**
 * Reduced-motion detection for autoplay gating. Honors both the OS media
 * query and the host `data-a11y-motion="reduced"` attribute.
 */
import { useEffect, useState } from 'react'

export function prefersReducedMotion(): boolean {
  try {
    if (typeof document !== 'undefined' && document.documentElement?.dataset?.a11yMotion === 'reduced') {
      return true
    }
  } catch {
    /* ignore */
  }
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
  } catch {
    return false
  }
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(prefersReducedMotion())
    setReduced(prefersReducedMotion())
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange)
      return () => query.removeEventListener('change', onChange)
    }
    return undefined
  }, [])

  return reduced || prefersReducedMotion()
}
