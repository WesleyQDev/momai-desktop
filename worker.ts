const wpath = require('node:path')
const fsPromises = require('node:fs/promises')
const fsSync = require('node:fs')
const { createIpcDesktopStorage: createDesktopStorage, resolveExtensionId: resolveExtensionIdSafe } = require('./ipc-storage.ts')

/* ──────────────────────────────────────────────
   Persistent worker entry for MomAI Desktop.

   The host forks backgroundScript directly as a worker process, so this
   file implements the host protocol (ready, execute, heartbeat, shutdown)
   and delegates tool calls to the runtime module (runtime.ts).
   ────────────────────────────────────────────── */

const [rawSkillId, skillPath] = process.argv.slice(2)

let skillId = 'momai-desktop'
let skillIdError = ''
try {
  skillId = resolveExtensionIdSafe(rawSkillId, 'momai-desktop')
} catch (err: any) {
  skillIdError = err && err.message ? err.message : String(err)
}

const dataDir =
  process.env.MOMAI_DATA_DIR ||
  process.env.MOMAI_NODE_CORE_DATA_DIR ||
  wpath.resolve(__dirname, '..', '..', 'data')

const storageBase = wpath.join(dataDir, 'extensions', skillId)

function send(msg) {
  try {
    if (typeof process.send === 'function') process.send(msg)
  } catch {
    /* host unreachable */
  }
}

// Host-owned SQLite over IPC (isolated per dev mode). storageDir stays as the
// display path; reads/writes go through storage-request like other workers.
let storageResponseListener: ((msg: any) => void) | null = null
const ipcBridge = createDesktopStorage({
  send: (msg) => send(msg),
  onResponse: (fn) => {
    storageResponseListener = fn
  },
  storageDir: storageBase,
  extensionId: skillId,
})

async function migrateLegacySharedJsonOnce() {
  let current = null
  try {
    current = await ipcBridge.storage.get('desktop-settings')
  } catch {
    return
  }
  if (current !== null && current !== undefined) return
  const legacyFile = wpath.join(storageBase, 'desktop-settings.json')
  try {
    if (!fsSync.existsSync(legacyFile)) return
    const parsed = JSON.parse(fsSync.readFileSync(legacyFile, 'utf-8'))
    if (parsed && typeof parsed === 'object') {
      await ipcBridge.storage.set('desktop-settings', parsed)
    }
  } catch {
    /* keep host storage as source of truth */
  }
}

const storage = ipcBridge.storage

const momai = {
  log: (message) => send({ type: 'log', message: String(message) }),
  sendEvent: (eventType, data) => send({ type: 'event', eventType, data }),
  storage,
  async loadAsset(relativePath) {
    const base = wpath.resolve(skillPath || __dirname)
    const full = wpath.resolve(base, String(relativePath || ''))
    if (!full.startsWith(base + wpath.sep) && full !== base) {
      throw new Error('loadAsset: path escapes extension directory')
    }
    const bytes = new Uint8Array(await fsPromises.readFile(full))
    return { bytes, text: new TextDecoder().decode(bytes) }
  },
  async saveFile(relativePath, content) {
    const base = wpath.resolve(skillPath || __dirname)
    const full = wpath.resolve(base, String(relativePath || ''))
    if (!full.startsWith(base + wpath.sep) && full !== base) {
      throw new Error('saveFile: path escapes extension directory')
    }
    let buffer
    if (typeof content === 'string') buffer = Buffer.from(content, 'utf-8')
    else if (content instanceof Uint8Array) buffer = Buffer.from(content)
    else throw new Error('saveFile: content must be a string or Uint8Array')
    if (buffer.length > 5 * 1024 * 1024) {
      throw new Error('saveFile: file exceeds 5MB limit')
    }
    await fsPromises.mkdir(wpath.dirname(full), { recursive: true })
    await fsPromises.writeFile(full, buffer)
    return { ok: true, path: relativePath }
  },
}

function loadRuntime() {
  const runtimePath = wpath.join(skillPath || __dirname, 'runtime.ts')
  if (!fsSync.existsSync(runtimePath)) {
    throw new Error(`runtime module not found: ${runtimePath}`)
  }
  // eslint-disable-next-line global-require
  return require(runtimePath)
}

let runtime: any = null
let isShuttingDown = false
let executionTail = Promise.resolve()
let pendingExecutions = 0
let activeControlCalls = 0
let resetRequested = false
let heartbeatTimer: any = null

function clearRuntimeCache() {
  try {
    const base = wpath.resolve(skillPath || __dirname) + wpath.sep
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(base) && key !== __filename) delete require.cache[key]
    }
  } catch {
    /* best effort */
  }
}

/* Reload only when no execute is pending. Clear the module cache first and
   keep runtime null on failure so the next execute retries the load and
   reports a real error instead of using half-cleared state. */
function reloadRuntimeSafely() {
  clearRuntimeCache()
  runtime = null
  try {
    runtime = loadRuntime()
  } catch (err: any) {
    runtime = null
    send({ type: 'log', message: `Runtime reload failed: ${err && err.message ? err.message : String(err)}` })
  }
}

async function handleExecute(msg) {
  const { requestId, payload } = msg
  try {
    if (!runtime) runtime = loadRuntime()
    const result = await runtime.execute({ ...(payload || {}), momai })
    send({ type: 'response', requestId, result: result || { ok: true } })
  } catch (err: any) {
    const message = err && err.message ? err.message : String(err)
    send({
      type: 'response',
      requestId,
      result: {
        ok: false,
        error: message,
        tool: (payload && payload.toolName) || 'desktop',
        instruction: `Desktop worker error: ${message}`,
      },
    })
  }
}

function reloadWhenIdle() {
  if (pendingExecutions > 0 || activeControlCalls > 0) return
  if (!resetRequested) return
  resetRequested = false
  reloadRuntimeSafely()
}

function enqueueExecute(msg) {
  if (msg.reset !== false) resetRequested = true
  pendingExecutions++
  const task = async () => {
    try {
      await handleExecute(msg)
    } finally {
      pendingExecutions--
      reloadWhenIdle()
    }
  }
  executionTail = executionTail.then(task, task)
}

async function shutdown() {
  if (isShuttingDown) return
  isShuttingDown = true
  if (heartbeatTimer) clearInterval(heartbeatTimer)
  try {
    const fn = runtime
      && (runtime.destroy || runtime.cleanup || runtime.stop || runtime.onShutdown)
    if (typeof fn === 'function') {
      await Promise.race([
        Promise.resolve(fn()),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ])
    }
  } catch {
    /* best effort */
  }
  try {
    ipcBridge.shutdown()
  } catch {
    /* best effort */
  }
  process.exit?.(0)
}

process.on?.('SIGTERM', () => shutdown())
process.on?.('SIGINT', () => shutdown())

process.on?.('message', (msg) => {
  if (!msg || typeof msg !== 'object') return
  if (msg.type === 'storage-response') {
    try {
      if (typeof storageResponseListener === 'function') storageResponseListener(msg)
    } catch {
      /* listener errors stay local */
    }
    return
  }
  if (msg.type === 'shutdown') {
    shutdown().catch(() => {})
    return
  }
  if (msg.type !== 'execute') return
  /* desktop_stop_run is a control call: it must reach the shared run store
     while a long execute (desktop_act) is still awaiting provider I/O. */
  const toolName = msg.payload && msg.payload.toolName
  if (toolName === 'desktop_stop_run') {
    activeControlCalls++
    handleExecute(msg)
      .catch(() => {})
      .finally(() => {
        activeControlCalls--
        reloadWhenIdle()
      })
    return
  }
  enqueueExecute(msg)
})

async function startWorker() {
  try {
    if (skillIdError) throw new Error(`Invalid skill id: ${skillIdError}`)
    runtime = loadRuntime()
    await migrateLegacySharedJsonOnce()
    send({ type: 'log', message: `Host initialized (PID: ${process.pid})` })
    send({ type: 'ready' })
  } catch (err: any) {
    const message = err && err.message ? err.message : String(err)
    send({ type: 'log', message: `Failed to load extension: ${message}` })
    send({ type: 'init_error', error: message })
    process.exit?.(1)
  }
}

startWorker()

heartbeatTimer = setInterval(() => {
  send({ type: 'heartbeat', timestamp: Date.now() })
}, 30000)
