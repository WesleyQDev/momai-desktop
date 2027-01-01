const SNAPSHOT_TTL_MS = 90_000
const MAX_RUNS = 30
const MAX_STEPS_PER_RUN = 100

const snapshots = new Map<string, { snapshot: any; storedAt: number }>()
const runs = new Map<string, any>()
let snapshotSeq = 0
let runSeq = 0
/* Cache only a successfully resolved load per host bridge; a failed or
   timed-out storage read is retried on the next call instead of pinning
   permissive defaults for the worker lifetime. */
const settingsStates: WeakMap<object, { value: any; pending: Promise<any> | null }> = new WeakMap()

function nowIso() {
  return new Date().toISOString()
}

function newSnapshotId() {
  snapshotSeq += 1
  return `snap-${Date.now().toString(36)}-${snapshotSeq}`
}

function newRunId() {
  runSeq += 1
  return `run-${Date.now().toString(36)}-${runSeq}`
}

/* ── Snapshots ─────────────────────────────── */

function putSnapshot(snapshot: any) {
  const id = newSnapshotId()
  snapshots.set(id, { snapshot, storedAt: Date.now() })
  // Bound cache size.
  if (snapshots.size > 20) {
    const oldest = snapshots.keys().next()
    if (!oldest.done) snapshots.delete(oldest.value)
  }
  return id
}

function getSnapshot(id?: string) {
  if (!id) return null
  const entry = snapshots.get(id)
  if (!entry) return null
  if (Date.now() - entry.storedAt > SNAPSHOT_TTL_MS) {
    snapshots.delete(id)
    return null
  }
  return entry.snapshot
}

function latestSnapshot() {
  let best: any = null
  for (const [id, entry] of snapshots) {
    if (Date.now() - entry.storedAt > SNAPSHOT_TTL_MS) {
      snapshots.delete(id)
      continue
    }
    if (!best || entry.storedAt > best.storedAt) best = { id, ...entry }
  }
  return best
}

/* ── Runs ──────────────────────────────────── */

function createRun(objective?: string) {
  const id = newRunId()
  const run = {
    id,
    objective: String(objective || '').slice(0, 200),
    status: 'active',
    steps: [],
    snapshotId: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  runs.set(id, run)
  if (runs.size > MAX_RUNS) {
    const oldest = runs.keys().next()
    if (!oldest.done) runs.delete(oldest.value)
  }
  return run
}

function getRun(id?: string) {
  if (!id) return null
  return runs.get(id) || null
}

function latestActiveRun() {
  let best: any = null
  for (const run of runs.values()) {
    if (run.status !== 'active') continue
    if (!best || run.updatedAt > best.updatedAt) best = run
  }
  return best
}

function listRuns(limit?: number) {
  const all = Array.from(runs.values()).sort((a, b) =>
    a.updatedAt < b.updatedAt ? 1 : -1
  )
  const n = limit && limit > 0 ? Math.min(limit, MAX_RUNS) : 10
  return all.slice(0, n).map((run) => ({
    id: run.id,
    objective: run.objective,
    status: run.status,
    totalSteps: run.steps.length,
    updatedAt: run.updatedAt,
  }))
}

function appendStep(runId: string, step: any) {
  const run = runs.get(runId)
  if (!run) return null
  const entry: { ts: string; kind: string; label: string; detail: unknown; frame?: string; context?: string } = {
    ts: nowIso(),
    kind: String((step && step.kind) || 'info'),
    label: String((step && step.label) || '').slice(0, 300),
    detail: step && step.detail !== undefined ? step.detail : undefined,
  }
  if (step && typeof step.frame === 'string' && step.frame) entry.frame = step.frame
  if (step && typeof step.context === 'string' && step.context) entry.context = step.context.slice(0, 160)
  run.steps.push(entry)
  if (run.steps.length > MAX_STEPS_PER_RUN) {
    run.steps = run.steps.slice(run.steps.length - MAX_STEPS_PER_RUN)
  }
  run.updatedAt = nowIso()
  return run
}

function finishRun(runId: string, status: string) {
  const run = runs.get(runId)
  if (!run) return null
  /* Terminal states are final: a late stop/timeout can't rewrite a run that
     already completed (or turn stopped into done, and vice versa). */
  if (run.status !== 'active') return run
  run.status = status === 'error' ? 'error' : status === 'stopped' ? 'stopped' : 'done'
  run.updatedAt = nowIso()
  return run
}

/* ── Settings (allowlist, limits, replay, safe-stop) ───── */

function clampInt(value: unknown, fallback: number, min: number, max: number) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function defaultSettings() {
  return {
    allowedApps: [],
    recordVisuals: true,
    maxSteps: 50,
    maxRunMinutes: 10,
    safeStop: true,
    backgroundOnly: false,
    /* By default, allow temporary foreground takeover (and restore focus
       right after) without interrupting the user; users can still enable
       askBeforeForeground or backgroundOnly in settings. */
    askBeforeForeground: false,
  }
}

/* Boolean flags arrive stringified from some hosts ("True"): accept true,
   "true" (any case, trimmed), 1 and 0/False. Null/undefined or ambiguous
   values keep the explicit fallback so missing consent semantics fail safe. */
function asBool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (value === 1) return true
    if (value === 0) return false
    return fallback
  }
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase()
    if (s === 'true' || s === '1') return true
    if (s === 'false' || s === '0') return false
  }
  return fallback
}

function normalizeAllowedApps(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((app: unknown) => String(app === undefined || app === null ? '' : app).trim())
    .filter(Boolean)
}

/* Single normalization point for stored/default settings. Null booleans and
   missing fields fall back to the safe defaults instead of silently turning
   into false. */
function normalizeSettings(input: unknown): any {
  const stored: any = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  return {
    allowedApps: normalizeAllowedApps(stored.allowedApps),
    recordVisuals: asBool(stored.recordVisuals, true),
    maxSteps: clampInt(stored.maxSteps, 50, 1, 100),
    maxRunMinutes: clampInt(stored.maxRunMinutes, 10, 0, 120),
    safeStop: asBool(stored.safeStop, true),
    backgroundOnly: asBool(stored.backgroundOnly, false),
    askBeforeForeground: asBool(stored.askBeforeForeground, false),
  }
}

const SETTINGS_PATCH_KEYS = [
  'allowedApps',
  'recordVisuals',
  'maxSteps',
  'maxRunMinutes',
  'safeStop',
  'backgroundOnly',
  'askBeforeForeground',
]

/* True when a settings call carries any writable field (used to reject
   model-side writes on the read-only tool). */
function hasSettingsPatch(patch: unknown): boolean {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false
  const record = patch as Record<string, unknown>
  return SETTINGS_PATCH_KEYS.some((key) => record[key] !== undefined)
}

function parseRangeInt(value: unknown, field: string, min: number, max: number): number {
  const raw = typeof value === 'string' ? value.trim() : value
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (raw === '' || raw === null || raw === undefined || !Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${field} must be an integer between ${min} and ${max}`)
  }
  return n
}

function applySettingsPatch(current: any, patch: unknown): any {
  const p: any = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}
  const has = (key: string) => p[key] !== undefined && p[key] !== null
  const next = { ...current }
  if (has('allowedApps')) {
    if (!Array.isArray(p.allowedApps)) throw new Error('allowedApps must be an array of program names')
    next.allowedApps = normalizeAllowedApps(p.allowedApps)
  }
  if (has('recordVisuals')) next.recordVisuals = asBool(p.recordVisuals, current.recordVisuals)
  if (has('maxSteps')) next.maxSteps = parseRangeInt(p.maxSteps, 'maxSteps', 1, 100)
  if (has('maxRunMinutes')) next.maxRunMinutes = parseRangeInt(p.maxRunMinutes, 'maxRunMinutes', 0, 120)
  if (has('safeStop')) next.safeStop = asBool(p.safeStop, current.safeStop)
  if (has('backgroundOnly')) next.backgroundOnly = asBool(p.backgroundOnly, current.backgroundOnly)
  if (has('askBeforeForeground')) next.askBeforeForeground = asBool(p.askBeforeForeground, current.askBeforeForeground)
  return normalizeSettings(next)
}

function settingsStateFor(momai: any): { value: any; pending: Promise<any> | null } {
  const key = momai && (typeof momai === 'object' || typeof momai === 'function') ? momai : null
  if (!key) return { value: null, pending: null }
  let state = settingsStates.get(key)
  if (!state) {
    state = { value: null, pending: null }
    settingsStates.set(key, state)
  }
  return state
}

/* Strict load (throws on storage failure) shared by saveSettings so a failed
   read never lets a partial patch overwrite stored values. Concurrent calls
   share one in-flight storage read; only a resolved load is cached. */
function loadSettingsStrict(momai: any): Promise<any> {
  const state = settingsStateFor(momai)
  if (state.value) return Promise.resolve(state.value)
  if (state.pending) return state.pending
  if (!momai || !momai.storage || typeof momai.storage.get !== 'function') {
    return Promise.reject(new Error('Settings storage unavailable'))
  }
  let getPromise: Promise<any>
  try {
    getPromise = Promise.resolve(momai.storage.get('desktop-settings'))
  } catch (err) {
    return Promise.reject(err)
  }
  const pending = getPromise
    .then((stored: unknown) => {
      const normalized = normalizeSettings(stored)
      state.value = normalized
      return normalized
    })
    .finally(() => {
      if (state.pending === pending) state.pending = null
    })
  state.pending = pending
  return pending
}

async function loadSettings(momai: any): Promise<any> {
  try {
    return await loadSettingsStrict(momai)
  } catch {
    /* Storage failure/timeout: return safe defaults for this call only and
       keep no cache so the next call retries. */
    return defaultSettings()
  }
}

async function saveSettings(momai: any, patch: unknown): Promise<any> {
  const current = await loadSettingsStrict(momai)
  const next = applySettingsPatch(current, patch)
  if (!momai || !momai.storage || typeof momai.storage.set !== 'function') {
    throw new Error('Settings storage unavailable')
  }
  /* Write failures propagate: the cache only changes after a successful
     persist, so callers can surface the error and retry safely. */
  await momai.storage.set('desktop-settings', next)
  settingsStateFor(momai).value = next
  return next
}

/* Foreground consent policy shared by every automation path.
   - backgroundOnly strictly forbids mouse/keyboard takeover (even with
     allowForeground), matching its documented "never" promise.
   - askBeforeForeground defaults to false so foreground fallback runs and
     restores focus smoothly without asking on every click.
   - explicit askBeforeForeground:true requires explicit allowForeground:true. */
function shouldBlockForegroundPolicy(settings: unknown, explicitConsent: unknown): boolean {
  const s: any = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {}
  if (asBool(s.backgroundOnly, false) === true) return true
  const ask = asBool(s.askBeforeForeground, false)
  if (ask === false) return false
  return !(asBool(explicitConsent, false) === true)
}

function isAppAllowed(settings: { allowedApps?: unknown[] } | null | undefined, appName?: string) {
  if (!settings || !Array.isArray(settings.allowedApps) || settings.allowedApps.length === 0) return true
  const norm = String(appName || '').trim().toLowerCase()
  // Fail closed on unknown identity when an allowlist is configured.
  if (!norm) return false
  return settings.allowedApps.some((a) => String(a || '').trim().toLowerCase() === norm)
}

async function emitRunEvent(momai: any, eventType: string, data: any): Promise<void> {
  try {
    if (momai && typeof momai.sendEvent === 'function') {
      await momai.sendEvent(eventType, data)
    }
  } catch {
    /* events are best effort */
  }
}

/* ── Chat card ─────────────────────────────── */

function buildRunCard(run: any): any {
  const steps = Array.isArray(run.steps) ? run.steps.slice(-6) : []
  const last = steps.length > 0 ? steps[steps.length - 1] : null
  return {
    type: 'momai-desktop-run',
    data: {
      extension: 'momai-desktop',
      runId: run.id,
      status: run.status,
      objective: run.objective,
      currentStep: last ? last.label : '',
      lastAction: last ? last.label : '',
      totalSteps: run.steps.length,
      steps: steps.map((s: any) => ({ ts: s.ts, kind: s.kind, label: s.label })),
      snapshotId: run.snapshotId,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    },
  }
}

module.exports = {
  SNAPSHOT_TTL_MS,
  putSnapshot,
  getSnapshot,
  latestSnapshot,
  createRun,
  getRun,
  latestActiveRun,
  listRuns,
  appendStep,
  finishRun,
  defaultSettings,
  normalizeSettings,
  normalizeAllowedApps,
  hasSettingsPatch,
  parseRangeInt,
  loadSettings,
  loadSettingsStrict,
  saveSettings,
  isAppAllowed,
  shouldBlockForegroundPolicy,
  emitRunEvent,
  buildRunCard,
}
