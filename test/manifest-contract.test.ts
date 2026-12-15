import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const extensionDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

interface ManifestTool {
  name: string
  description?: string
  target?: string
  clientType?: string
  parameters?: {
    type?: string
    required?: string[]
    properties?: Record<string, unknown>
  }
}

interface Manifest {
  id: string
  version: string
  name: string
  description: string
  category: string
  tags: string[]
  readme: Record<string, string>
  locales: Record<string, { name: string; description: string; category: string; tags: string[] }>
  icon: string
  sidebar_icon?: string
  icon_bg: string
  app_icon: string
  background: boolean
  backgroundScript: string
  permissions: string[]
  ui: { page: string; panel: string }
  eventTypes: Record<string, { label: string; fields: Record<string, { label: string; type: string }> }>
  chatHooks: { onTurnEnd: { tool: string } }
  routes: Array<{ method: string; path: string; tool: string }>
  tools: ManifestTool[]
  storage: { locations: string[] }
}

const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8')) as Manifest
const pkg = JSON.parse(fs.readFileSync(path.join(extensionDir, 'package.json'), 'utf8')) as {
  version: string
  scripts: Record<string, string>
}

function exists(rel: string): boolean {
  return fs.existsSync(path.join(extensionDir, rel))
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}

// Minimal glob matcher for the declared storage patterns (** and * only).
function globMatches(pattern: string, value: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '\u0001')
    .replace(/\*\*/g, '\u0002')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0001/g, '(?:.*/)?')
    .replace(/\u0002/g, '.*')
  return new RegExp(`^${escaped}$`).test(value)
}

describe('manifest contract', () => {
  it('keeps id and version in sync with package.json', () => {
    expect(manifest.id).toBe('momai-desktop')
    expect(manifest.version).toBe(pkg.version)
  })

  it('declares UI outputs whose sources exist (build.mjs derives src/<name>.tsx)', () => {
    expect(manifest.ui.page).toBe('dist/page.js')
    expect(manifest.ui.panel).toBe('dist/panel.js')
    expect(exists('src/page.tsx')).toBe(true)
    expect(exists('src/panel.tsx')).toBe(true)
  })

  it('points the background script at an existing file', () => {
    expect(manifest.background).toBe(true)
    // Raw TypeScript worker: the host forks it directly (see PACKAGING.md).
    expect(manifest.backgroundScript).toBe('worker.ts')
    expect(exists(manifest.backgroundScript)).toBe(true)
  })

  it('references existing static assets', () => {
    expect(exists(manifest.icon_bg)).toBe(true)
    expect(exists(manifest.app_icon)).toBe(true)
    expect(manifest.icon.startsWith('<svg')).toBe(true)
    // icon/sidebar_icon duplication is kept deliberately: the host fallback
    // from icon to sidebar_icon is unconfirmed (NC, see PACKAGING.md).
    expect(manifest.sidebar_icon).toBe(manifest.icon)
  })

  it('maps every locale to an existing README', () => {
    const localeTags = Object.keys(manifest.locales).sort()
    expect(localeTags).toEqual(['de', 'en-US', 'es', 'fr', 'it', 'pt-BR'])
    expect(Object.keys(manifest.readme).sort()).toEqual(localeTags)
    for (const rel of Object.values(manifest.readme)) {
      expect(exists(rel), rel).toBe(true)
    }
  })

  it('keeps inline locales complete and the top level aligned with pt-BR', () => {
    for (const [tag, locale] of Object.entries(manifest.locales)) {
      expect(locale.name.trim(), tag).not.toBe('')
      expect(locale.description.trim(), tag).not.toBe('')
      expect(locale.category.trim(), tag).not.toBe('')
      expect(locale.tags.length, tag).toBeGreaterThan(0)
      for (const entry of locale.tags) expect(entry.trim(), tag).not.toBe('')
    }
    const pt = manifest.locales['pt-BR']
    expect(stableStringify(manifest.tags)).toBe(stableStringify(pt.tags))
    expect(manifest.description).toBe(pt.description)
    expect(manifest.category).toBe(pt.category)
  })

  it('mirrors every inline locale into locales/<tag>.json', () => {
    for (const [tag, locale] of Object.entries(manifest.locales)) {
      const file = path.join(extensionDir, 'locales', `${tag}.json`)
      expect(fs.existsSync(file), `locales/${tag}.json`).toBe(true)
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
      expect(stableStringify(parsed), `locales/${tag}.json`).toBe(stableStringify(locale))
    }
  })

  it('declares routes against published tools or explicit hidden page hooks', () => {
    const toolNames = new Set(manifest.tools.map((tool) => tool.name))
    // Hidden page route tools are intentionally absent from the model-facing
    // tool list; the runtime rejects model/chat calls for them.
    const hiddenRouteTools = new Set(['desktop_page_settings'])
    const paths = new Set<string>()
    for (const route of manifest.routes) {
      expect(route.method).toBe('POST')
      expect(paths.has(route.path), route.path).toBe(false)
      paths.add(route.path)
      const valid = toolNames.has(route.tool) || hiddenRouteTools.has(route.tool)
      expect(valid, `${route.path} -> ${route.tool}`).toBe(true)
    }
    expect(toolNames.has('desktop_page_settings')).toBe(false)
    expect(new Map(manifest.routes.map((route) => [route.path, route.tool])).get('/settings')).toBe(
      'desktop_page_settings'
    )
    // /open, /refresh and /rescan have no in-repo consumer but are a
    // published contract (automation actions); removal needs host
    // confirmation — see PACKAGING.md. Pin the current mapping meanwhile.
    const byPath = new Map(manifest.routes.map((route) => [route.path, route.tool]))
    expect(byPath.get('/open')).toBe('open_local_item')
    expect(byPath.get('/refresh')).toBe('search_local_items')
    expect(byPath.get('/rescan')).toBe('search_local_items')
  })

  it('declares well-formed event types and the turn-card hook', () => {
    const allowedTypes = new Set(['string', 'number', 'boolean'])
    for (const [eventName, event] of Object.entries(manifest.eventTypes)) {
      expect(event.label.trim(), eventName).not.toBe('')
      expect(Object.keys(event.fields).length, eventName).toBeGreaterThan(0)
      for (const [fieldName, field] of Object.entries(event.fields)) {
        expect(field.label.trim(), `${eventName}.${fieldName}`).not.toBe('')
        expect(allowedTypes.has(field.type), `${eventName}.${fieldName}`).toBe(true)
      }
    }
    // Host hook, not a model tool: dispatched by the host at turn end.
    expect(manifest.chatHooks.onTurnEnd.tool).toBe('desktop_turn_card')
    expect(manifest.tools.map((tool) => tool.name)).not.toContain('desktop_turn_card')
  })

  it('declares storage locations covering the runtime file layout', () => {
    // Runtime writes nested replay frames: frames/<runId>/step-NN.jpg.
    const framesPattern = manifest.storage.locations.find((loc) => loc.startsWith('frames/'))
    expect(framesPattern).toBeDefined()
    expect(globMatches(framesPattern as string, 'frames/run-abc/step-01.jpg')).toBe(true)
    const capturesPattern = manifest.storage.locations.find((loc) => loc.startsWith('captures/'))
    expect(capturesPattern).toBeDefined()
    expect(globMatches(capturesPattern as string, 'captures/print-1.jpg')).toBe(true)
  })

  it('keeps tool schemas within the server budgets', () => {
    const bytes = unescape(encodeURIComponent(JSON.stringify(manifest.tools))).length
    expect(bytes).toBeLessThanOrEqual(12288)
    for (const tool of manifest.tools) {
      expect(tool.name.trim()).not.toBe('')
      expect(tool.description && tool.description.trim().length).toBeGreaterThan(0)
      expect((tool.description || '').length).toBeLessThanOrEqual(1000)
      expect(tool.parameters && tool.parameters.type).toBe('object')
      const properties = tool.parameters && tool.parameters.properties ? tool.parameters.properties : {}
      for (const required of (tool.parameters && tool.parameters.required) || []) {
        expect(Object.prototype.hasOwnProperty.call(properties, required), `${tool.name}.${required}`).toBe(true)
      }
    }
  })

  it('keeps SKILL.md inside the model-visible budget with critical rules intact', () => {
    const buf = fs.readFileSync(path.join(extensionDir, 'SKILL.md')) as unknown as { length: number }
    // Server limit is 5120 bytes; only the first ~4.5 KB reach the model,
    // so the whole critical content must fit in that window.
    expect(buf.length).toBeLessThanOrEqual(5120)
    expect(buf.length).toBeLessThanOrEqual(4608)
    const head = fs.readFileSync(path.join(extensionDir, 'SKILL.md'), 'utf8')
    for (const critical of [
      'allowForeground:true',
      'desktop_click {ref, snapshotId?, allowForeground?}',
      'desktop_type {ref, text, submit?, snapshotId?, allowForeground?}',
      'desktop_press {ref, key, snapshotId?, allowForeground?}',
      'desktop_describe',
      'TELA OPACA',
      'snapshotId'
    ]) {
      expect(head, critical).toContain(critical)
    }
    // Ending a successful task needs no stop tool: the card appears alone
    // at turn end, and desktop_stop_run marks the run as stopped.
    expect(head).toContain('não chame ao concluir')
  })

  it('wires the typecheck script to all three tsconfigs', () => {
    const typecheck = pkg.scripts.typecheck || ''
    for (const config of ['tsconfig.json', 'tsconfig.strict.json', 'tsconfig.ui.json']) {
      expect(typecheck, config).toContain(config)
    }
  })
})
