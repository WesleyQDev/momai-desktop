const wfFs = require('node:fs/promises')
const wfPath = require('node:path')

const WF_MAX_ASSET_BYTES = 5 * 1024 * 1024
const WF_MAX_SAVE_BYTES = 5 * 1024 * 1024

const WF_PROTECTED_DIRS = new Set([
  'uia',
  'desktop',
  'src',
  'locales',
  'assets',
  'test',
  'node_modules',
  '.git',
])

const WF_PROTECTED_TOP_FILES = new Set([
  'manifest.json',
  'runtime.ts',
  'worker.ts',
  'worker-files.ts',
  'ipc-storage.ts',
  'package.json',
  'pnpm-lock.yaml',
  'runtime-shim.d.ts',
  'build.mjs',
  'tsconfig.json',
  'tsconfig.strict.json',
  'tsconfig.ui.json',
  'skill.md',
  'readme.md',
  'readme.pt-br.md',
  'readme.de.md',
  'readme.es.md',
  'readme.fr.md',
  'readme.it.md',
  'automation.md',
])

const WF_PROTECTED_EXTENSIONS = new Set(['.ps1', '.ts', '.tsx', '.js', '.mjs', '.cjs'])

function normalizeRelativePath(relativePath: unknown) {
  const raw = String(relativePath === undefined || relativePath === null ? '' : relativePath)
  if (!raw || raw.includes('\0')) return null
  if (wfPath.isAbsolute(raw) || /^[a-zA-Z]:[\\/]/.test(raw)) return null
  const normalized = wfPath.normalize(raw).replace(/\\/g, '/')
  if (!normalized || normalized === '.' || normalized === '..') return null
  if (normalized.startsWith('../') || normalized.includes('/../')) return null
  return normalized.replace(/^\.\//, '')
}

function isProtectedExtensionPath(relativePath: unknown) {
  const normalized = normalizeRelativePath(relativePath)
  if (!normalized) return true
  const lower = normalized.toLowerCase()
  if (WF_PROTECTED_TOP_FILES.has(lower)) return true
  const parts = lower.split('/')
  if (WF_PROTECTED_DIRS.has(parts[0])) return true
  const ext = wfPath.extname(lower)
  if (WF_PROTECTED_EXTENSIONS.has(ext)) return true
  return false
}

function isWithinBase(baseReal: string, candidate: string) {
  const base = wfPath.resolve(baseReal)
  const target = wfPath.resolve(candidate)
  if (process.platform === 'win32') {
    const baseLower = base.toLowerCase()
    const targetLower = target.toLowerCase()
    return targetLower === baseLower || targetLower.startsWith(baseLower + wfPath.sep.toLowerCase())
  }
  return target === base || target.startsWith(base + wfPath.sep)
}

function resolveLexicalTarget(baseResolved: string, relativePath: unknown, label: string) {
  const rel = normalizeRelativePath(relativePath)
  if (!rel) throw new Error(`${label}: invalid relative path`)
  const full = wfPath.resolve(baseResolved, rel)
  if (!isWithinBase(baseResolved, full) || full.toLowerCase() === wfPath.resolve(baseResolved).toLowerCase()) {
    throw new Error(`${label}: path escapes extension directory`)
  }
  return { rel, full }
}

async function realBase(baseDir: unknown) {
  return wfFs.realpath(wfPath.resolve(String(baseDir || '.')))
}

async function resolveRealTarget(baseReal: string, full: string, label: string) {
  // Verify every existing path component resolves under the real base, so a
  // symlink/junction cannot redirect reads or writes outside the extension.
  const parent = wfPath.dirname(full)
  const missing: string[] = [wfPath.basename(full)]
  let probe = parent
  while (true) {
    try {
      const real = await wfFs.realpath(probe)
      if (!isWithinBase(baseReal, real)) {
        throw new Error(`${label}: path escapes extension directory`)
      }
      const resolved = missing.length > 0 ? wfPath.join(real, ...missing.reverse()) : real
      if (!isWithinBase(baseReal, resolved)) {
        throw new Error(`${label}: path escapes extension directory`)
      }
      return resolved
    } catch (err: any) {
      if (err && err.code === 'ENOENT') {
        const next = wfPath.dirname(probe)
        if (next === probe) throw new Error(`${label}: path escapes extension directory`)
        missing.push(wfPath.basename(probe))
        probe = next
        continue
      }
      throw err
    }
  }
}

async function loadConfinedAssetFile(baseDir: unknown, relativePath: unknown) {
  const baseResolved = wfPath.resolve(String(baseDir || '.'))
  const baseReal = await realBase(baseResolved)
  const target = resolveLexicalTarget(baseResolved, relativePath, 'loadAsset')
  let realTarget = target.full
  try {
    realTarget = await wfFs.realpath(target.full)
  } catch (err: any) {
    if (err && err.code === 'ENOENT') throw new Error('loadAsset: file not found')
    throw err
  }
  if (!isWithinBase(baseReal, realTarget)) {
    throw new Error('loadAsset: path escapes extension directory')
  }
  const stat = await wfFs.stat(realTarget)
  if (!stat.isFile()) throw new Error('loadAsset: path is a directory')
  if (stat.size > WF_MAX_ASSET_BYTES) throw new Error('loadAsset: file exceeds 5MB limit')
  const bytes = new Uint8Array(await wfFs.readFile(realTarget))
  return { bytes, text: new TextDecoder().decode(bytes) }
}

async function saveConfinedFile(baseDir: unknown, relativePath: unknown, content: unknown) {
  const baseResolved = wfPath.resolve(String(baseDir || '.'))
  const baseReal = await realBase(baseResolved)
  const target = resolveLexicalTarget(baseResolved, relativePath, 'saveFile')
  if (isProtectedExtensionPath(target.rel)) {
    throw new Error('saveFile: refusing to overwrite protected extension file')
  }
  let buffer
  if (typeof content === 'string') buffer = Buffer.from(content, 'utf-8')
  else if (content instanceof Uint8Array) buffer = Buffer.from(content)
  else throw new Error('saveFile: content must be a string or Uint8Array')
  if (buffer.length > WF_MAX_SAVE_BYTES) {
    throw new Error('saveFile: file exceeds 5MB limit')
  }
  const realTarget = await resolveRealTarget(baseReal, target.full, 'saveFile')
  if (!isWithinBase(baseReal, realTarget)) {
    throw new Error('saveFile: path escapes extension directory')
  }
  let existing: any = null
  try {
    existing = await wfFs.lstat(realTarget)
  } catch (err: any) {
    if (!err || err.code !== 'ENOENT') throw err
  }
  if (existing) {
    if (existing.isDirectory()) throw new Error('saveFile: target is a directory')
    if (existing.isSymbolicLink()) {
      const realExisting = await wfFs.realpath(realTarget)
      if (!isWithinBase(baseReal, realExisting)) {
        throw new Error('saveFile: path escapes extension directory')
      }
    }
  }
  await wfFs.mkdir(wfPath.dirname(realTarget), { recursive: true })
  await wfFs.writeFile(realTarget, buffer)
  return { ok: true, path: relativePath }
}

module.exports = {
  MAX_ASSET_BYTES: WF_MAX_ASSET_BYTES,
  MAX_SAVE_BYTES: WF_MAX_SAVE_BYTES,
  normalizeRelativePath,
  isProtectedExtensionPath,
  isWithinBase,
  loadConfinedAssetFile,
  saveConfinedFile,
}
