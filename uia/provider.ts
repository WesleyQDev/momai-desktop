const childProcess = require('node:child_process')
const nodePath = require('node:path')
const nodeOs = require('node:os')
const nodeCrypto = require('node:crypto')

let execFileImpl = childProcess.execFile
let platformOverride: string | null = null

const MAX_PAYLOAD_BYTES = 64 * 1024
const MAX_CONCURRENT_SCRIPTS = 2

let activeScripts = 0
const scriptWaiters: Array<() => void> = []

function acquireScriptSlot() {
  if (activeScripts < MAX_CONCURRENT_SCRIPTS) {
    activeScripts += 1
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    scriptWaiters.push(resolve)
  })
}

function releaseScriptSlot() {
  const next = scriptWaiters.shift()
  if (next) {
    next()
    return
  }
  if (activeScripts > 0) activeScripts -= 1
}

const DUMP_TIMEOUT_MS = 20000
const INVOKE_TIMEOUT_MS = 15000
const CAPTURE_TIMEOUT_MS = 25000
const FOREGROUND_DISPLAY_TIMEOUT_MS = 8000

const SHOOT_MAX_WIDTH = 800
const SHOOT_JPEG_QUALITY = 55

const VISION_DESCRIBE_TIMEOUT_MS = 90000
const VISION_DESCRIBE_MAX_TOKENS = 512

function isSupported() {
  return (platformOverride || process.platform) === 'win32'
}

function normalizeWindowHandle(value: unknown, opts?: { allowOmitted?: boolean }) {
  const allowOmitted = !!(opts && opts.allowOmitted === true)
  if (allowOmitted) {
    if (value === undefined || value === null || value === '' || value === 0 || value === '0') return 0
  }
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return null
  return n
}

function buildActionPayload(action: unknown, defaults: Record<string, any> | null) {
  const base = action && typeof action === 'object' ? action : {}
  const payload = defaults ? { ...defaults, ...base } : base
  const text = JSON.stringify(payload)
  if (Buffer.byteLength(text, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw new Error(`payload_too_large: action payload exceeds ${MAX_PAYLOAD_BYTES} bytes`)
  }
  return text
}

function scriptPath(name: string) {
  return nodePath.join(__dirname, 'scripts', name)
}

function parseJsonOutput(stdout: unknown) {
  const text = String(stdout || '').trim()
  if (!text) throw new Error('Empty automation output')
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  // The scripts print a single compressed JSON line; tolerate extra lines.
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i])
    } catch {
      /* try previous line */
    }
  }
  throw new Error('Could not parse automation output')
}

function runScript(
  name: string,
  args?: string[],
  timeoutMs?: number,
  opts?: { stdin?: string }
): Promise<any> {
  return new Promise((resolve, reject) => {
    if (!isSupported()) {
      reject(new Error('NOT_SUPPORTED'))
      return
    }
    const options = opts && typeof opts === 'object' ? opts : {}
    const timeout = timeoutMs || DUMP_TIMEOUT_MS
    const stdinText =
      options.stdin !== undefined && options.stdin !== null
        ? String(options.stdin)
        : null
    if (stdinText !== null && Buffer.byteLength(stdinText, 'utf8') > MAX_PAYLOAD_BYTES) {
      reject(new Error(`payload_too_large: action payload exceeds ${MAX_PAYLOAD_BYTES} bytes`))
      return
    }
    acquireScriptSlot().then(() => {
      let settled = false
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        releaseScriptSlot()
        fn()
      }
      const fullArgs = [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy', 'Bypass',
        '-File', scriptPath(name),
      ].concat(args || [])
      const callback = (err: any, stdout: any, stderr: any) => {
        if (err) {
          const timedOut = err.killed === true || /timed?\s*out/i.test(String(err.message || ''))
          const detail = String(
            stderr || (timedOut ? `timed out after ${timeout}ms` : err.message) || ''
          ).slice(0, 500)
          finish(() => reject(new Error(`Automation script failed: ${detail}`)))
          return
        }
        try {
          const parsed = parseJsonOutput(stdout)
          finish(() => resolve(parsed))
        } catch (parseErr) {
          finish(() => reject(parseErr))
        }
      }
      let child: any = null
      try {
        child = execFileImpl('powershell.exe', fullArgs, {
          timeout,
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
        }, callback)
      } catch (spawnErr: any) {
        finish(() => reject(new Error(`Could not start automation: ${spawnErr.message}`)))
        return
      }
      if (child && child.stdin) {
        try {
          if (typeof child.stdin.on === 'function') child.stdin.on('error', () => {})
          if (stdinText !== null) child.stdin.end(stdinText, 'utf8')
          else child.stdin.end()
        } catch {
          /* child exited before stdin could be written */
        }
      }
      if (child && typeof child.on === 'function') {
        child.on('error', (spawnErr: any) => {
          finish(() => reject(new Error(`Could not start automation: ${spawnErr.message}`)))
        })
      }
    }).catch((err: any) => reject(err))
  })
}

/**
 * Reads the accessibility tree. Scope: 'active' (foreground window) or
 * 'desktop' (whole desktop, heavier). Pass a window handle to read that
 * window instead of the foreground one; 0/omitted keeps foreground.
 */
async function dumpTree(scope: string, hwnd: unknown) {
  const safeScope = scope === 'desktop' ? 'desktop' : 'active'
  const args = [
    '-Scope', safeScope,
    '-MaxDepth', '16',
    '-MaxNodes', '400',
  ]
  const id = normalizeWindowHandle(hwnd, { allowOmitted: true })
  if (id === null) {
    throw new Error('invalid_payload: window handle must be a positive integer')
  }
  if (id > 0) args.push('-Hwnd', String(id))
  return runScript('dump-uia.ps1', args, DUMP_TIMEOUT_MS)
}

/**
 * Lists top-level windows without touching focus: [{ hwnd, title, app }].
 * Used to bind a task to an already-open window behind the foreground one.
 */
function listWindows() {
  return runScript('list-windows.ps1', [], DUMP_TIMEOUT_MS)
}

/**
 * Performs one action on a previously snapshotted element.
 * action: { path, action: 'invoke'|'click'|'setvalue'|'sendkeys'|'press',
 *           text?, submit?, key? }
 */
async function invokeAction(action: any) {
  const payload = buildActionPayload(action, null)
  return runScript('invoke-uia.ps1', [], INVOKE_TIMEOUT_MS, { stdin: payload })
}

const ACT_TIMEOUT_MS = 25000

/**
 * Merged find+act+tree in ONE process: locates by visible name/role,
 * acts on the live element immediately (no stale refs), and returns the
 * fresh tree for the next step. Replaces dump+invoke+dump ping-pong.
 * action: { findName?, findRole?, action, text?, submit?, key?,
 *           returnTree?, maxDepth?, maxNodes? }
 */
async function actOnTree(action: any) {
  const payload = buildActionPayload(action, { returnTree: true })
  return runScript('invoke-uia.ps1', [], ACT_TIMEOUT_MS, { stdin: payload })
}

/**
 * Downscales a JPEG/PNG buffer to a small JPEG buffer (pure JS).
 */
function downscaleShot(jpeg: any, shot: any, maxWidth: number, quality: number) {
  const decoded = jpeg.decode(shot, { maxMemoryUsageInMB: 512 })
  const srcW = decoded.width
  const srcH = decoded.height
  const dstW = Math.min(maxWidth, srcW)
  const dstH = Math.max(1, Math.round((srcH * dstW) / srcW))
  const dst = Buffer.alloc(dstW * dstH * 4)
  const src = decoded.data
  for (let y = 0; y < dstH; y++) {
    const srcY = Math.min(srcH - 1, Math.floor((y * srcH) / dstH))
    for (let x = 0; x < dstW; x++) {
      const srcX = Math.min(srcW - 1, Math.floor((x * srcW) / dstW))
      const s = (srcY * srcW + srcX) * 4
      const d = (y * dstW + x) * 4
      dst[d] = src[s]
      dst[d + 1] = src[s + 1]
      dst[d + 2] = src[s + 2]
      dst[d + 3] = 255
    }
  }
  const buffer = jpeg.encode({ data: dst, width: dstW, height: dstH }, quality).data
  return { buffer, width: dstW, height: dstH }
}

/**
 * Downscales a JPEG buffer to a small JPEG buffer (pure JS). Callers pass the
 * max width/quality policy; omitted values keep the replay default.
 */
function downscaleBufferDetailed(buffer: any, maxWidth?: number, quality?: number) {
  const jpeg = require('jpeg-js')
  return downscaleShot(
    jpeg,
    buffer,
    maxWidth || SHOOT_MAX_WIDTH,
    quality || SHOOT_JPEG_QUALITY
  )
}

function downscaleBuffer(buffer: any, maxWidth?: number, quality?: number) {
  return downscaleBufferDetailed(buffer, maxWidth, quality).buffer
}

/**
 * Downscales any JPEG buffer under an explicit visual policy. Returns null
 * when the buffer cannot be decoded, so callers can fall back to the original.
 */
function downscaleJpegToLimit(buffer: any, maxWidth?: number, quality?: number) {
  try {
    return downscaleBuffer(buffer, maxWidth, quality)
  } catch {
    return null
  }
}

/**
 * Pure: maps the optional 0-based `screen` index to one entry of the display
 * list. Omitted index means the first display (`fallback: true`); an index
 * that is out of range returns null so the caller decides between refusing
 * the call and capturing the primary display.
 */
function resolveDisplayEntry(displays: any[], screen: unknown) {
  const list = Array.isArray(displays) ? displays : []
  if (list.length === 0) return null
  if (screen === undefined || screen === null || screen === '') {
    return { index: 0, entry: list[0], fallback: true }
  }
  const idx = Math.trunc(Number(screen))
  if (!Number.isFinite(idx) || idx < 0 || idx >= list.length) return null
  return { index: idx, entry: list[idx], fallback: false }
}

/** Lists the connected displays: [{ id, name }]. Empty array on failure. */
async function listDisplays() {
  try {
    const screenshot = require('screenshot-desktop')
    const displays = await screenshot.listDisplays()
    return Array.isArray(displays) ? displays : []
  } catch {
    return []
  }
}

/**
 * Pure: index of the display containing `point`, or -1 when none does.
 * Used to translate the foreground window center into a display index.
 */
function pickDisplayIndexByPoint(displays: any[], point: any) {
  const list = Array.isArray(displays) ? displays : []
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return -1
  for (let i = 0; i < list.length; i++) {
    const entry = list[i]
    if (!entry) continue
    const left = Number(entry.left)
    const top = Number(entry.top)
    const right = Number(entry.right)
    const bottom = Number(entry.bottom)
    if (!Number.isFinite(left) || !Number.isFinite(top)) continue
    if (!Number.isFinite(right) || !Number.isFinite(bottom)) continue
    if (point.x >= left && point.x < right && point.y >= top && point.y < bottom) return i
  }
  return -1
}

/**
 * Display index of the screen where the foreground window is, so a plain
 * "print da tela" on a multi-monitor setup captures the screen in use.
 * Returns -1 when it cannot be determined (single display, script failure,
 * minimized window): callers fall back to the default display.
 */
async function foregroundDisplayIndex(displays: any[]) {
  if (!Array.isArray(displays) || displays.length < 2) return -1
  let res: any = null
  try {
    res = await runScript('foreground-display.ps1', [], FOREGROUND_DISPLAY_TIMEOUT_MS)
  } catch {
    return -1
  }
  if (!res || res.ok !== true) return -1
  return pickDisplayIndexByPoint(displays, {
    x: Number(res.centerX),
    y: Number(res.centerY)
  })
}

/**
 * Captures one display as a downscaled JPEG buffer.
 * opts: { screen?: 0-based display index, preferForeground?, maxWidth?, quality? }.
 * With no explicit `screen` and `preferForeground`, the screen in use wins.
 * Returns { ok, buffer, display, name } or { ok: false, error }.
 */
async function captureDisplayBuffer(opts?: any) {
  const settings = opts && typeof opts === 'object' ? opts : {}
  try {
    const displayList = await listDisplays()
    const explicit =
      settings.screen !== undefined && settings.screen !== null && settings.screen !== ''
    let resolved = resolveDisplayEntry(displayList, settings.screen)
    if (displayList.length > 0 && !resolved) {
      return {
        ok: false,
        error: `Display ${String(settings.screen)} not found (${displayList.length} display(s) available)`
      }
    }
    if (!explicit && settings.preferForeground === true && displayList.length > 1) {
      const preferred = await foregroundDisplayIndex(displayList)
      if (preferred >= 0) {
        resolved = { index: preferred, entry: displayList[preferred], fallback: true }
      }
    }
    const screenshot = require('screenshot-desktop')
    const shotArgs: { format: string; screen?: unknown } = { format: 'jpg' }
    if (resolved && resolved.entry && resolved.entry.id) shotArgs.screen = resolved.entry.id
    const shot = await screenshot(shotArgs)
    const buffer = downscaleBuffer(shot, settings.maxWidth, settings.quality)
    return {
      ok: true,
      buffer,
      display: resolved ? resolved.index : null,
      name: resolved && resolved.entry ? String(resolved.entry.name || '') : ''
    }
  } catch (err: any) {
    return { ok: false, error: `Could not capture the screen: ${err.message}` }
  }
}

/**
 * Captures one display to outPath as a small JPEG.
 * Returns { ok, path, display, name } — never throws for capture failures.
 */
async function captureDisplayToFile(outPath: string, opts?: any) {
  const dest = String(outPath || '')
  if (!dest) return { ok: false, error: 'Empty output path' }
  const shot = await captureDisplayBuffer(opts)
  if (!shot.ok) return shot
  try {
    const fs = require('node:fs')
    await fs.promises.mkdir(nodePath.dirname(dest), { recursive: true })
    await fs.promises.writeFile(dest, shot.buffer)
    return { ok: true, path: dest, display: shot.display, name: shot.name }
  } catch (err: any) {
    return { ok: false, error: `Could not write the capture: ${err.message}` }
  }
}

/**
 * Captures one display as a JPEG data URL (no file is written).
 * opts: { screen?: 0-based display index, maxWidth?, quality? }.
 * Returns { ok, dataUrl, display, name }.
 */
async function captureDisplayDataUrl(screen: unknown, opts?: any) {
  const settings = { ...(opts && typeof opts === 'object' ? opts : {}) }
  if (settings.screen === undefined && screen !== undefined) settings.screen = screen
  const shot = await captureDisplayBuffer(settings)
  if (!shot.ok) return shot
  return {
    ok: true,
    dataUrl: `data:image/jpeg;base64,${shot.buffer.toString('base64')}`,
    display: shot.display,
    name: shot.name
  }
}

/**
 * Captures ONE top-level window to outPath as a small JPEG through the
 * capture-window script (PrintWindow first, screen-region fallback).
 * opts: { maxWidth?, quality? }. Returns { ok, path, width, height, method }.
 */
async function captureWindowToFile(hwnd: unknown, outPath: string, opts?: any) {
  const id = normalizeWindowHandle(hwnd)
  if (id === null) return { ok: false, error: 'Invalid window handle' }
  const dest = String(outPath || '')
  if (!dest) return { ok: false, error: 'Empty output path' }
  const settings = opts && typeof opts === 'object' ? opts : {}
  let res: any = null
  try {
    res = await runScript(
      'capture-window.ps1',
      ['-Hwnd', String(id), '-OutPath', dest],
      CAPTURE_TIMEOUT_MS
    )
  } catch (err: any) {
    return { ok: false, error: err.message }
  }
  if (!res || res.ok !== true) {
    return { ok: false, error: (res && res.error) || 'Window capture failed' }
  }
  const method = res.method
  let finalWidth = Number(res.width) || 0
  let finalHeight = Number(res.height) || 0
  try {
    const fs = require('node:fs')
    const raw = await fs.promises.readFile(dest)
    const small = downscaleBufferDetailed(raw, settings.maxWidth, settings.quality)
    await fs.promises.writeFile(dest, small.buffer)
    finalWidth = small.width
    finalHeight = small.height
  } catch (err: any) {
    return { ok: false, error: `Could not encode the window capture: ${err.message}` }
  }
  return { ok: true, path: dest, width: finalWidth, height: finalHeight, method }
}

function captureCacheRoot() {
  const custom = String(process.env.MOMAI_DESKTOP_CACHE_DIR || '').trim()
  if (custom) return nodePath.resolve(custom)
  const dataDir = String(process.env.MOMAI_DATA_DIR || '').trim()
  if (dataDir) return nodePath.join(dataDir, 'extensions', 'momai-desktop', 'tmp')
  return nodePath.join(nodeOs.tmpdir(), 'momai-desktop-cache')
}

async function createPrivateCaptureTarget() {
  const fs = require('node:fs')
  const base = captureCacheRoot()
  await fs.promises.mkdir(base, { recursive: true })
  const dir = await fs.promises.mkdtemp(nodePath.join(base, 'capture-'))
  const file = nodePath.join(dir, `${nodeCrypto.randomUUID()}.jpg`)
  return { dir, file }
}

/**
 * Captures one top-level window as a JPEG data URL (via a private per-call
 * temporary directory under the extension cache, since the capture script
 * returns the image on disk).
 * Returns { ok, dataUrl, width, height }.
 */
async function captureWindowDataUrl(hwnd: unknown, opts?: any) {
  const fs = require('node:fs')
  let temp: any = null
  try {
    temp = await createPrivateCaptureTarget()
    const shot = await captureWindowToFile(hwnd, temp.file, opts)
    if (!shot.ok) return shot
    const bytes = await fs.promises.readFile(temp.file)
    return {
      ok: true,
      dataUrl: `data:image/jpeg;base64,${bytes.toString('base64')}`,
      width: shot.width,
      height: shot.height
    }
  } catch (err: any) {
    return { ok: false, error: `Could not read the window capture: ${err.message}` }
  } finally {
    if (temp) {
      try {
        await fs.promises.rm(temp.dir, { recursive: true, force: true })
      } catch {
        /* best effort */
      }
    }
  }
}

/**
 * Describes an already captured image for the model (detail questions,
 * tricky areas). Reuses the host route POST /extensions/llm/vision (same
 * contract the momai-vision extension uses: Bearer session token,
 * {image_base64, prompt, max_tokens}). Returns {ok, text} or
 * {ok:false, unavailable:true, error} when no vision model is on.
 */
async function describeImage(question: string, dataUrl: string) {
  const apiUrl = String(process.env.MOMAI_API_URL || '').replace(/\/$/, '')
  const token = String(process.env.MOMAI_SESSION_TOKEN || '')
  if (!apiUrl) return { ok: false, unavailable: true, error: 'Host API URL unavailable' }
  const imageBase64 = String(dataUrl || '').split(',')[1] || ''
  if (!imageBase64) return { ok: false, error: 'Empty image payload' }
  const prompt = String(question || 'Descreva em detalhes o que aparece nesta screenshot do computador.').slice(0, 500)
  let res: any = null
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), VISION_DESCRIBE_TIMEOUT_MS)
    try {
      res = await fetch(`${apiUrl}/extensions/llm/vision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          image_base64: imageBase64,
          prompt,
          max_tokens: VISION_DESCRIBE_MAX_TOKENS,
          caller: 'momai-desktop',
        }),
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }
  } catch (err: any) {
    return { ok: false, unavailable: true, error: `Vision request failed: ${err.message}` }
  }
  if (!res || !res.ok) {
    return { ok: false, unavailable: true, error: `Vision unavailable (HTTP ${res ? res.status : 'noresponse'})` }
  }
  let data: any = null
  try {
    data = await res.json()
  } catch {
    return { ok: false, error: 'Vision returned an unreadable response' }
  }
  if (data && data.visionAvailable === false) {
    return { ok: false, unavailable: true, error: String(data.error || 'vision_unavailable') }
  }
  let text = data && data.text !== undefined && data.text !== null ? data.text : ''
  if (typeof text !== 'string') {
    try {
      text = String((text && text.text) || '')
    } catch {
      text = ''
    }
  }
  if (!text.trim()) return { ok: false, error: 'Vision returned an empty description.' }
  return { ok: true, text: text.trim() }
}

module.exports = {
  isSupported,
  dumpTree,
  listWindows,
  invokeAction,
  actOnTree,
  listDisplays,
  captureDisplayBuffer,
  captureDisplayToFile,
  captureDisplayDataUrl,
  captureWindowToFile,
  captureWindowDataUrl,
  describeImage,
  downscaleJpegToLimit,
}

module.exports.__internals = {
  resolveDisplayEntry,
  pickDisplayIndexByPoint,
  normalizeWindowHandle,
  buildActionPayload,
  downscaleBufferDetailed,
  captureCacheRoot,
  createPrivateCaptureTarget,
  MAX_PAYLOAD_BYTES,
  setExecFileForTests: (fn: any) => {
    execFileImpl = fn || childProcess.execFile
  },
  resetExecFileForTests: () => {
    execFileImpl = childProcess.execFile
  },
  setPlatformForTests: (platform: any) => {
    platformOverride = platform || null
  },
  resetPlatformForTests: () => {
    platformOverride = null
  },
  getActiveScriptCountForTests: () => activeScripts,
  getQueuedScriptCountForTests: () => scriptWaiters.length,
}
