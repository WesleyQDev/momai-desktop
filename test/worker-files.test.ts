import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const require = createRequire(import.meta.url)
const files = require('../desktop/worker-files.ts') as {
  MAX_ASSET_BYTES: number
  MAX_SAVE_BYTES: number
  normalizeRelativePath: (rel: unknown) => string | null
  isProtectedExtensionPath: (rel: unknown) => boolean
  loadConfinedAssetFile: (base: string, rel: unknown) => Promise<{ bytes: Uint8Array; text: string }>
  saveConfinedFile: (base: string, rel: unknown, content: unknown) => Promise<{ ok: boolean; path: string }>
}

let base = ''
let outside = ''

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'momai-files-base-'))
  outside = mkdtempSync(join(tmpdir(), 'momai-files-outside-'))
  mkdirSync(join(base, 'frames'), { recursive: true })
  writeFileSync(join(base, 'asset.txt'), 'hello asset')
  writeFileSync(join(base, 'big.bin'), new Uint8Array(files.MAX_ASSET_BYTES + 10))
  writeFileSync(join(outside, 'secret.txt'), 'outside secret')
})

afterEach(() => {
  try { rmSync(base, { recursive: true, force: true }) } catch {}
  try { rmSync(outside, { recursive: true, force: true }) } catch {}
})

describe('worker file confinement', () => {
  it('loads files inside the extension base', async () => {
    const res = await files.loadConfinedAssetFile(base, 'asset.txt')
    expect(res.text).toBe('hello asset')
    expect(res.bytes).toBeInstanceOf(Uint8Array)
  })

  it('rejects traversal, absolute paths, directories and oversized assets', async () => {
    await expect(files.loadConfinedAssetFile(base, '../secret.txt')).rejects.toThrow(/escapes|invalid/)
    await expect(files.loadConfinedAssetFile(base, join(outside, 'secret.txt'))).rejects.toThrow(/invalid|escapes/)
    await expect(files.loadConfinedAssetFile(base, 'frames')).rejects.toThrow(/directory/)
    await expect(files.loadConfinedAssetFile(base, 'big.bin')).rejects.toThrow(/5MB/)
  })

  it('rejects reading through a junction/symlink that leaves the base', async () => {
    const linkPath = join(base, 'escape-link')
    try {
      symlinkSync(outside, linkPath, 'junction')
    } catch {
      // Creating links may need privileges on some hosts; the realpath check
      // still covers the code path when the environment allows it.
      return
    }
    await expect(files.loadConfinedAssetFile(base, 'escape-link/secret.txt')).rejects.toThrow(/escapes/)
  })

  it('refuses to overwrite extension code, scripts and manifest', async () => {
    const protectedPaths = [
      'manifest.json',
      'runtime.ts',
      'worker.ts',
      'uia/scripts/invoke-uia.ps1',
      'desktop/runs.ts',
      'locales/en-US.json',
      'SKILL.md',
      'src/page.tsx',
    ]
    for (const rel of protectedPaths) {
      expect(files.isProtectedExtensionPath(rel), rel).toBe(true)
      await expect(files.saveConfinedFile(base, rel, 'x'), rel).rejects.toThrow(/protected/)
    }
  })

  it('allows data files and rejects traversal, directories, oversized content and symlink escapes', async () => {
    const saved = await files.saveConfinedFile(base, 'frames/run-1/step-1.jpg', 'img')
    expect(saved).toEqual({ ok: true, path: 'frames/run-1/step-1.jpg' })
    expect(readFileSync(join(base, 'frames/run-1/step-1.jpg'), 'utf8')).toBe('img')

    await expect(files.saveConfinedFile(base, '../escape.txt', 'x')).rejects.toThrow(/escapes|invalid/)
    await expect(files.saveConfinedFile(base, 'frames', 'x')).rejects.toThrow(/directory/)
    await expect(files.saveConfinedFile(base, 'too-big.txt', new Uint8Array(files.MAX_SAVE_BYTES + 1))).rejects.toThrow(/5MB/)
    await expect(files.saveConfinedFile(base, 'bad.txt', { nope: true })).rejects.toThrow(/string or Uint8Array/)

    const linkPath = join(base, 'save-link')
    try {
      symlinkSync(outside, linkPath, 'junction')
    } catch {
      return
    }
    await expect(files.saveConfinedFile(base, 'save-link/evil.txt', 'x')).rejects.toThrow(/escapes/)
    expect(existsSync(join(outside, 'evil.txt'))).toBe(false)
  })
})
