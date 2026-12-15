const wpath = require('node:path')
const fsSync = require('node:fs')
const { loadConfinedAssetFile: readConfinedAsset, saveConfinedFile: writeConfinedFile } = require('./desktop/worker-files.ts')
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

function send(msg: any) {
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
  send: (msg: any) => send(msg),
  onResponse: (fn: (msg: any) => void) => {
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
  log: (message: unknown) => send({ type: 'log', message: String(message) }),
  sendEvent: (eventType: string, data: any) => send({ type: 'event', eventType, data }),
  storage,
  async loadAsset(relativePath: string) {
    return readConfinedAsset(skillPath || __dirname, relativePath)
  },
  async saveFile(relativePath: string, content: string | Uint8Array) {
    return writeConfinedFile(skillPath || __dirname, relativePath, content)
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

async function handleExecute(msg: any) {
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

function enqueueExecute(msg: any) {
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

process.on?.('message', (msg: any) => {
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
