// IPC storage bridge for the MomAI Desktop persistent worker.
//
// Persistent workers are forked directly by the host, so key-value state must
// go through host-owned SQLite over IPC (isolated per dev mode) instead of
// JSON files in the shared extensions directory.

function codedError(code: string, message: string) {
  const err: any = new Error(message)
  err.code = code
  err.errorCode = code
  return err
}

/* Extension id becomes a single directory segment under
   <dataDir>/extensions/<id>, so reject anything that could escape it. */
function resolveExtensionId(value: unknown, fallback = 'momai-desktop'): string {
  if (value === undefined || value === null) return fallback
  const raw = String(value).trim()
  if (!raw) return fallback
  if (raw === '.' || raw === '..' || /[\\/\0]/.test(raw) || !/^[A-Za-z0-9._-]+$/.test(raw)) {
    throw codedError('invalid_extension_id', `invalid extension id: ${raw}`)
  }
  return raw
}

function createIpcDesktopStorage({
  send,
  onResponse,
  storageDir,
  timeoutMs = 30000,
  maxPending = 256,
  extensionId = 'momai-desktop',
}: any = {}) {
  const effectiveExtensionId = resolveExtensionId(extensionId, 'momai-desktop')
  let seq = 0
  let closed = false
  const pending = new Map<string, { resolve: (value: any) => void; reject: (err: any) => void; timer: any }>()

  if (typeof onResponse === 'function') {
    onResponse((msg: any) => {
      if (closed) return
      if (!msg || msg.type !== 'storage-response' || !msg.requestId) return
      const entry = pending.get(msg.requestId)
      if (!entry) return
      pending.delete(msg.requestId)
      clearTimeout(entry.timer)
      const result = msg.result && typeof msg.result === 'object' ? msg.result : {}
      if (result.ok !== true) {
        const code = result.errorCode || (msg.result === undefined || msg.result === null ? 'storage_malformed' : 'storage_error')
        const detail = result.error || (code === 'storage_malformed' ? 'storage response missing ok' : 'storage request failed')
        entry.reject(codedError(code, detail))
        return
      }
      entry.resolve(result.value)
    })
  }

  function call(method: string, args: any[]): Promise<any> {
    if (closed) return Promise.reject(codedError('storage_shutdown', 'storage bridge is shut down'))
    if (pending.size >= maxPending) {
      return Promise.reject(codedError('storage_busy', 'too many pending storage requests'))
    }
    return new Promise((resolve, reject) => {
      const requestId = 'desktop-' + Date.now() + '.' + seq++
      const timer = setTimeout(() => {
        if (!pending.has(requestId)) return
        pending.delete(requestId)
        reject(codedError('storage_timeout', 'storage IPC timeout: ' + method))
      }, timeoutMs)
      if (timer.unref) timer.unref()
      pending.set(requestId, { resolve, reject, timer })
      try {
        send({ type: 'storage-request', requestId, method, args, extensionId: effectiveExtensionId })
      } catch (err: any) {
        pending.delete(requestId)
        clearTimeout(timer)
        reject(codedError('storage_send_error', err && err.message ? err.message : String(err)))
      }
    })
  }

  function shutdown(reason = 'storage bridge shut down') {
    if (closed) return
    closed = true
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(codedError('storage_shutdown', reason))
    }
    pending.clear()
  }

  function area(prefix: string, methods: string[]) {
    return Object.fromEntries(methods.map((name: string) => [name, (...args: any[]) => call(prefix + '.' + name, args)]))
  }

  const storageMethods = area('storage', ['get', 'set', 'getMany', 'setMany', 'delete', 'listKeys', 'migrate'])
  return {
    storage: {
      storageDir,
      get: storageMethods.get,
      set: async (key: string, value: any, opts?: any) => {
        await call('storage.set', opts === undefined ? [key, value] : [key, value, opts])
      },
      getMany: storageMethods.getMany,
      setMany: storageMethods.setMany,
      delete: async (key: string, opts?: any) => {
        await call('storage.delete', opts === undefined ? [key] : [key, opts])
      },
      listKeys: storageMethods.listKeys,
      migrate: storageMethods.migrate
    },
    collections: area('collections', ['insert', 'list', 'count', 'search', 'remove', 'clear', 'upsert', 'upsertMany']),
    sessionFiles: area('sessionFiles', ['write', 'read', 'list', 'remove']),
    shutdown,
    pendingCount: () => pending.size,
  }
}

module.exports = {
  createIpcDesktopStorage,
  resolveExtensionId,
}
