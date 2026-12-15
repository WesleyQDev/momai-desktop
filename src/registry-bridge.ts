/**
 * Registers chat-card renderers through the host SDK when available,
 * falling back to the global renderer shim injected by the host loader.
 * Registration is deduped per type within this bundle and failures are
 * logged instead of swallowed silently.
 */
import { getSDK } from 'momai:sdk'

const registered = new Set<string>()

export function registerRenderer(type: string, component: unknown): void {
  if (registered.has(type)) return
  registered.add(type)
  try {
    getSDK().registry.registerRenderer(type, component)
    return
  } catch (error) {
    console.warn(`[momai-desktop] SDK renderer registration failed for "${type}"; trying global shim.`, error)
  }
  try {
    const g = globalThis as unknown as {
      __skillRendererRegistry?: { registerRenderer: (t: string, c: unknown) => void }
    }
    if (typeof g.__skillRendererRegistry?.registerRenderer === 'function') {
      g.__skillRendererRegistry.registerRenderer(type, component)
    } else {
      console.warn(`[momai-desktop] No renderer registry available for "${type}".`)
    }
  } catch (error) {
    console.warn(`[momai-desktop] Global renderer registration failed for "${type}".`, error)
  }
}

export function navigateTo(path: string): void {
  try {
    window.dispatchEvent(new CustomEvent('momai_navigate', { detail: { path } }))
  } catch (error) {
    console.warn(`[momai-desktop] Navigation to "${path}" failed.`, error)
  }
}
