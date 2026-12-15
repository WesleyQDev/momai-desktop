#!/usr/bin/env node
/**
 * Extension-local preflight mirroring the server-side skill limits that the
 * parent packager enforces only in its CLI `check` branch (see PACKAGING.md).
 *
 * Usage:
 *   node scripts/check-extension.mjs [--dir <extension-dir>]
 *
 * Exit 0 = within limits; exit 1 = issues listed on stderr.
 * The same limits are pinned by test/manifest-contract.test.ts.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAX_TOOL_DESCRIPTION = 1000
const MAX_TOOLS_BYTES = 12288
const MAX_GUIDE_BYTES = 5120

const args = process.argv.slice(2)
let dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--dir' && args[i + 1]) {
    dir = path.resolve(args[i + 1])
    i += 1
  } else {
    console.error(`unknown argument "${args[i]}" (usage: node scripts/check-extension.mjs [--dir <extension-dir>])`)
    process.exit(2)
  }
}

const issues = []
const manifestPath = path.join(dir, 'manifest.json')
if (!fs.existsSync(manifestPath)) {
  console.error(`manifest.json not found in: ${dir}`)
  process.exit(1)
}
let manifest
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''))
} catch {
  console.error(`manifest.json is invalid JSON in: ${dir}`)
  process.exit(1)
}

const tools = Array.isArray(manifest.tools) ? manifest.tools : []
for (const [index, tool] of tools.entries()) {
  const label = tool && typeof tool.name === 'string' && tool.name ? tool.name : `#${index + 1}`
  if (!tool || typeof tool.name !== 'string' || !tool.name.trim()) {
    issues.push(`tool ${label} has no name`)
  }
  const description = tool && typeof tool.description === 'string' ? tool.description : ''
  if (!description.trim()) {
    issues.push(`tool '${label}' has no description (the model cannot know when to use it)`)
  } else if (description.length > MAX_TOOL_DESCRIPTION) {
    issues.push(`tool '${label}' description is ${description.length} chars (limit ${MAX_TOOL_DESCRIPTION})`)
  }
}
if (tools.length > 0) {
  const bytes = Buffer.byteLength(JSON.stringify(tools), 'utf8')
  if (bytes > MAX_TOOLS_BYTES) {
    issues.push(`tool set is ${(bytes / 1024).toFixed(1)} KB (budget ${(MAX_TOOLS_BYTES / 1024).toFixed(0)} KB)`)
  }
  const skillPath = path.join(dir, 'SKILL.md')
  if (!fs.existsSync(skillPath)) {
    issues.push('extension with tools but no SKILL.md (the model never learns how to use them)')
  } else {
    const guideBytes = fs.statSync(skillPath).size
    if (guideBytes > MAX_GUIDE_BYTES) {
      issues.push(
        `SKILL.md is ${(guideBytes / 1024).toFixed(1)} KB ` +
          `(limit ${(MAX_GUIDE_BYTES / 1024).toFixed(1)} KB; move detail to reference files)`
      )
    }
  }
}

// Declared paths that must exist in the repository (dist/ outputs are build
// artifacts: warn only, since a fresh checkout has not built yet).
for (const rel of [manifest.backgroundScript, manifest.icon_bg, manifest.app_icon]) {
  if (rel && !fs.existsSync(path.join(dir, rel))) issues.push(`manifest path does not exist: ${rel}`)
}
for (const rel of Object.values(manifest.readme || {})) {
  if (!fs.existsSync(path.join(dir, rel))) issues.push(`manifest readme does not exist: ${rel}`)
}
const ui = manifest.ui || {}
for (const rel of [ui.page, ui.panel]) {
  if (rel && !fs.existsSync(path.join(dir, rel))) {
    console.warn(`warning: build output missing (run node build.mjs): ${rel}`)
  }
}
const toolNames = new Set(tools.map((tool) => tool && tool.name))
// Hidden page/host route hooks are intentionally absent from manifest.tools
// (the runtime rejects model/chat calls for them); keep the explicit list in
// sync with test/manifest-contract.test.ts.
const hiddenRouteTools = new Set(['desktop_page_settings'])
for (const route of manifest.routes || []) {
  if (route && route.tool && !toolNames.has(route.tool) && !hiddenRouteTools.has(route.tool)) {
    issues.push(`route ${route.path} targets tool not in manifest.tools: ${route.tool}`)
  }
}

if (issues.length > 0) {
  console.error(`check-extension: ${issues.length} issue(s) in ${dir}`)
  for (const issue of issues) console.error(` - ${issue}`)
  process.exit(1)
}
console.log(
  `check-extension: OK (${tools.length} tools, ` +
    `${(Buffer.byteLength(JSON.stringify(tools), 'utf8') / 1024).toFixed(1)} KB tools, ` +
    `SKILL.md ${fs.existsSync(path.join(dir, 'SKILL.md')) ? fs.statSync(path.join(dir, 'SKILL.md')).size : 0} bytes)`
)
