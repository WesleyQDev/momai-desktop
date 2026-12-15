/**
 * MomAI Desktop — build script (esbuild).
 * Bundles the UI entries declared in manifest.json ("ui.page"/"ui.panel")
 * to their declared dist outputs (ESM, react external — provided by the host).
 * Source convention: dist/<name>.js is built from src/<name>.tsx.
 *
 * Usage:
 *   node build.mjs           — one-shot build (cleans dist/ first)
 *   node build.mjs --watch   — rebuild on source change (dev workflow)
 *
 * Note: in Dev (Symlinks) mode the host serves src/ directly, so a build is
 * only required for Store mode ("Testar Loja") and distribution.
 */
import { context } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const outdir = path.join(root, 'dist')
const isWatch = process.argv.includes('--watch')

const external = ['react', 'react-dom', 'react/jsx-runtime', 'momai:sdk']

// Derive the UI entries from the manifest so build output names can never
// drift from what the host loads. Values must be dist/*.js; the source is
// the matching src/<name>.tsx.
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'))
const uiEntries = []
for (const key of ['page', 'panel']) {
  const rel = manifest.ui && manifest.ui[key]
  if (!rel || typeof rel !== 'string') {
    throw new Error(`[momai-desktop] manifest.ui.${key} is missing — cannot derive build entry`)
  }
  const outfile = path.resolve(root, rel)
  if (!outfile.startsWith(outdir + path.sep) || !outfile.endsWith('.js')) {
    throw new Error(`[momai-desktop] manifest.ui.${key}="${rel}" must be a JS file under dist/`)
  }
  const name = path.basename(outfile, '.js')
  const entry = path.join(root, 'src', `${name}.tsx`)
  if (!fs.existsSync(entry)) {
    throw new Error(`[momai-desktop] missing UI source for manifest.ui.${key}: src/${name}.tsx`)
  }
  uiEntries.push({ entry, outfile })
}

// Clean dist/ safely: only ever the <root>/dist directory itself.
const resolvedOutdir = path.resolve(outdir)
if (path.dirname(resolvedOutdir) !== root || path.basename(resolvedOutdir) !== 'dist') {
  throw new Error(`[momai-desktop] refusing to clean unexpected outdir: ${resolvedOutdir}`)
}
fs.rmSync(resolvedOutdir, { recursive: true, force: true })
fs.mkdirSync(resolvedOutdir, { recursive: true })

const uiContexts = []
for (const { entry, outfile } of uiEntries) {
  uiContexts.push(
    await context({
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2020',
      external,
      sourcemap: false,
      logLevel: 'warning',
    })
  )
}

async function buildAll() {
  await Promise.all(uiContexts.map((ctx) => ctx.rebuild()))
  console.log('[momai-desktop] build done')
}

await buildAll()

if (isWatch) {
  await Promise.all(uiContexts.map((ctx) => ctx.watch()))
  console.log('[momai-desktop] watching for changes…')
  const dispose = async () => {
    await Promise.all(uiContexts.map((ctx) => ctx.dispose()))
    process.exit(0)
  }
  process.once('SIGINT', dispose)
  process.once('SIGTERM', dispose)
} else {
  await Promise.all(uiContexts.map((ctx) => ctx.dispose()))
}
