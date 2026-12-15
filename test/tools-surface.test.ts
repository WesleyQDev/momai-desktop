import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// runtime.ts is CJS (module.exports), loaded with native require like the host does.
const require = createRequire(import.meta.url)
const runtime = require('../runtime.ts') as {
  tools: Array<{
    name: string
    parameters?: { required?: string[]; properties?: Record<string, { enum?: string[] }> }
  }>
  execute: (input: {
    toolName?: string
    args?: Record<string, unknown>
    content?: string
    momai?: unknown
  }) => Promise<{ tool?: string; instruction?: string }>
}
const extensionDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

// Per-step primitive flow the model must drive itself, without a batched op.
const REQUIRED_TOOLS = [
  'desktop_launch',
  'desktop_snapshot',
  'desktop_find',
  'desktop_click',
  'desktop_type',
  'desktop_press',
  'desktop_stop_run'
]

// Prints are files: capture and chat display are separate tools with an
// explicit, generic scope instead of a fixed all-monitors behavior.
const CAPTURE_TOOLS = ['desktop_screenshot', 'desktop_show_image']

function readExtensionFile(name: string): string {
  return fs.readFileSync(path.join(extensionDir, name), 'utf8')
}

describe('exposed desktop tool surface', () => {
  it('hides desktop_act so the model works tool by tool', () => {
    const names = runtime.tools.map((tool) => tool.name)
    expect(names).not.toContain('desktop_act')
  })

  it('keeps the per-step primitives exposed', () => {
    const names = runtime.tools.map((tool) => tool.name)
    for (const tool of REQUIRED_TOOLS) {
      expect(names).toContain(tool)
    }
  })

  it('keeps capture and display as separate tools with a generic scope', () => {
    const names = runtime.tools.map((tool) => tool.name)
    for (const tool of CAPTURE_TOOLS) {
      expect(names).toContain(tool)
    }
    const screenshot = runtime.tools.find((tool) => tool.name === 'desktop_screenshot')
    expect(screenshot?.parameters?.properties?.scope?.enum).toEqual(['display', 'all', 'window'])
    const show = runtime.tools.find((tool) => tool.name === 'desktop_show_image')
    expect(show?.parameters?.required).toContain('paths')
  })

  it('keeps desktop_act out of manifest.json and SKILL.md', () => {
    const manifest = JSON.parse(readExtensionFile('manifest.json')) as {
      tools?: Array<{ name: string }>
    }
    expect((manifest.tools || []).map((tool) => tool.name)).not.toContain('desktop_act')
    expect(readExtensionFile('SKILL.md')).not.toContain('desktop_act')
  })

  it('keeps the manifest and runtime tool sets aligned', () => {
    const manifest = JSON.parse(readExtensionFile('manifest.json')) as {
      tools?: Array<{ name: string }>
    }
    const manifestNames = (manifest.tools || [])
      .map((tool) => tool.name)
      .filter(Boolean)
      .sort()
    const runtimeNames = runtime.tools
      .map((tool) => tool.name)
      .filter(Boolean)
      .sort()
    expect(runtimeNames).toEqual(manifestNames)
  })

  // Same names are not enough: the host builds the model schema and the
  // permission verdict from the manifest declaration, so every contract
  // field (description, parameters incl. required/enum/item types, target,
  // clientType) must match the runtime declaration exactly. Canonical
  // stringify ignores key order and undefined fields.
  it('keeps every manifest tool field in deep parity with the runtime', () => {
    const manifest = JSON.parse(readExtensionFile('manifest.json')) as {
      tools?: Array<Record<string, unknown>>
    }
    const runtimeByName = new Map(
      (runtime.tools as Array<Record<string, unknown>>).map((tool) => [String(tool.name), tool])
    )
    const drift: string[] = []
    for (const manifestTool of manifest.tools || []) {
      const name = String(manifestTool.name)
      const runtimeTool = runtimeByName.get(name)
      if (!runtimeTool) {
        drift.push(`${name}: missing from runtime`)
        continue
      }
      if (stableStringify(manifestTool) !== stableStringify(runtimeTool)) {
        const fields = ['description', 'parameters', 'target', 'clientType', 'permission'].filter(
          (key) => stableStringify(manifestTool[key]) !== stableStringify(runtimeTool[key])
        )
        drift.push(`${name}: differs on ${fields.join(', ') || '(other fields)'}`)
      }
    }
    expect(drift).toEqual([])
  })

  it('rejects hidden desktop_* tools instead of dispatching them', async () => {
    const momai = { log: () => {}, sendEvent: async () => {} }
    const hiddenAct = await runtime.execute({
      toolName: 'desktop_act',
      args: { steps: [{ op: 'wait', ms: 1 }] },
      content: '',
      momai,
    })
    expect(hiddenAct.instruction).toContain('Unknown tool')
    expect(hiddenAct.instruction).not.toContain('TASK DONE')
    const hiddenOther = await runtime.execute({
      toolName: 'desktop_does_not_exist',
      args: {},
      content: '',
      momai,
    })
    expect(hiddenOther.instruction).toContain('Unknown tool')
  })

  it('returns an unknown-tool instruction for typos and missing tool names', async () => {
    const momai = { log: () => {}, sendEvent: async () => {} }
    const typo = await runtime.execute({ toolName: 'search_local_itemz', args: { query: 'chrome' }, content: '', momai })
    expect(typo.instruction).toContain('Unknown tool')
    const missing = await runtime.execute({ toolName: undefined, args: {}, content: 'chrome', momai })
    expect(missing.instruction).toContain('Unknown tool')
  })
})

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`
}
