/**
 * Client for the MomAI Desktop extension routes.
 * Routes are manifest-driven (POST /runs, /run, /stop, /settings, /frames)
 * and served by the extension worker; most responses wrap the tool result
 * envelope whose `instruction` field carries a JSON payload.
 *
 * Failures are never conflated with empty results: a failed request throws
 * `DesktopApiError` so callers can render a distinct error state. Response
 * payloads are narrowed from `unknown` instead of trusted blindly.
 */
import { getSDK } from 'momai:sdk'

const EXT_ID = 'momai-desktop'

export interface RunStep {
  ts: string
  kind: string
  label: string
}

export interface DesktopRunSummary {
  id: string
  objective: string
  status: string
  totalSteps: number
  updatedAt: string
}

export interface DesktopRunDetail extends DesktopRunSummary {
  steps: RunStep[]
}

export interface DesktopSettings {
  allowedApps: string[]
  recordVisuals: boolean
  maxSteps: number
  maxRunMinutes: number
  safeStop: boolean
  backgroundOnly: boolean
  askBeforeForeground: boolean
}

export interface ReplayFrame {
  kind: 'image'
  label: string
  subtitle: string
  ts: string
  dataUrl: string
}

export interface FramesResult {
  frames: ReplayFrame[]
  truncated: boolean
  total: number
}

export class DesktopApiError extends Error {
  readonly code?: string

  constructor(message: string, code?: string) {
    super(message)
    this.name = 'DesktopApiError'
    this.code = code
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * Extracts the JSON payload carried by the tool-result `instruction`
 * envelope. Returns null when the payload has no instruction string or it
 * is not JSON (plain-text instructions are model-facing prose, not data).
 */
export function extractInstructionPayload(payload: unknown): unknown {
  if (!isRecord(payload)) return null
  const instruction = payload.instruction
  if (typeof instruction !== 'string') return null
  try {
    return JSON.parse(instruction) as unknown
  } catch {
    return null
  }
}

function apiErrorMessage(res: Record<string, unknown>): string {
  const error = res.error
  if (typeof error === 'string' && error) return error
  return 'Desktop extension request failed'
}

async function postRoute(route: string, body?: Record<string, unknown>): Promise<unknown> {
  const sdk = getSDK()
  const res: unknown = await sdk.api.post(`/extensions/${EXT_ID}${route}`, body ?? {})
  if (!isRecord(res) || res.ok !== true) {
    const record = isRecord(res) ? res : {}
    const code = typeof record.errorCode === 'string' ? record.errorCode : undefined
    throw new DesktopApiError(apiErrorMessage(record), code)
  }
  return extractInstructionPayload(res.data) ?? res.data
}

function parseRunSummary(value: unknown): DesktopRunSummary | null {
  if (!isRecord(value)) return null
  const id = asString(value.id || value.runId)
  if (!id) return null
  return {
    id,
    objective: asString(value.objective),
    status: asString(value.status),
    totalSteps: asFiniteNumber(value.totalSteps, 0),
    updatedAt: asString(value.updatedAt),
  }
}

function parseRunStep(value: unknown): RunStep | null {
  if (!isRecord(value)) return null
  return {
    ts: asString(value.ts),
    kind: asString(value.kind),
    label: asString(value.label),
  }
}

export async function listRuns(limit = 10): Promise<DesktopRunSummary[]> {
  const parsed = await postRoute('/runs', { limit })
  if (!isRecord(parsed) || !Array.isArray(parsed.runs)) {
    throw new DesktopApiError('Malformed runs response')
  }
  const runs: DesktopRunSummary[] = []
  for (const item of parsed.runs) {
    const run = parseRunSummary(item)
    if (run) runs.push(run)
  }
  return runs
}

export async function getRun(runId?: string): Promise<DesktopRunDetail | null> {
  if (!runId) return null
  const parsed = await postRoute('/run', { runId })
  const summary = parseRunSummary(parsed)
  if (!summary) throw new DesktopApiError('Run not found')
  const rawSteps = isRecord(parsed) && Array.isArray(parsed.steps) ? parsed.steps : []
  const steps: RunStep[] = []
  for (const item of rawSteps) {
    const step = parseRunStep(item)
    if (step) steps.push(step)
  }
  return {
    ...summary,
    totalSteps: summary.totalSteps || steps.length,
    steps,
  }
}

export async function stopRun(runId: string): Promise<boolean> {
  const parsed = await postRoute('/stop', { runId })
  if (!isRecord(parsed) || typeof parsed.status !== 'string') {
    throw new DesktopApiError('Malformed stop response')
  }
  return true
}

function parseFrame(value: unknown): ReplayFrame | null {
  if (!isRecord(value)) return null
  const dataUrl = asString(value.dataUrl)
  if (!dataUrl) return null
  return {
    kind: 'image',
    label: asString(value.label),
    subtitle: asString(value.subtitle),
    ts: asString(value.ts),
    dataUrl,
  }
}

/**
 * Frames envelope (NC — host forwarding is unconfirmed): the worker returns
 * the slides in top-level `frames`/`framesTruncated`/`framesTotal` fields,
 * outside the shared `instruction` JSON contract (the instruction only
 * carries a small `{runId,total}` summary so base64 never reaches the
 * model). Accept both shapes defensively: top-level fields first, then the
 * instruction payload, so either host behavior renders correctly.
 */
export function parseFramesPayload(data: unknown): FramesResult {
  const fromTopLevel = isRecord(data) && Array.isArray(data.frames) ? data : null
  const source = fromTopLevel ?? (isRecord(extractInstructionPayload(data)) ? (extractInstructionPayload(data) as Record<string, unknown>) : null)
  if (!source || !Array.isArray(source.frames)) {
    return { frames: [], truncated: false, total: 0 }
  }
  const frames: ReplayFrame[] = []
  for (const item of source.frames) {
    const frame = parseFrame(item)
    if (frame) frames.push(frame)
  }
  const totalField = source.framesTotal ?? source.total
  return {
    frames,
    truncated: source.framesTruncated === true || source.truncated === true,
    total: asFiniteNumber(totalField, frames.length),
  }
}

export async function getFrames(runId: string): Promise<FramesResult> {
  const sdk = getSDK()
  const res: unknown = await sdk.api.post(`/extensions/${EXT_ID}/frames`, { runId })
  if (!isRecord(res) || res.ok !== true) {
    const record = isRecord(res) ? res : {}
    const code = typeof record.errorCode === 'string' ? record.errorCode : undefined
    throw new DesktopApiError(apiErrorMessage(record), code)
  }
  return parseFramesPayload(res.data)
}

function parseSettings(value: unknown): DesktopSettings {
  const record = isRecord(value) ? value : {}
  return {
    allowedApps: Array.isArray(record.allowedApps)
      ? record.allowedApps.filter((a): a is string => typeof a === 'string')
      : [],
    recordVisuals: record.recordVisuals !== false,
    maxSteps: asFiniteNumber(record.maxSteps, 50),
    maxRunMinutes: asFiniteNumber(record.maxRunMinutes, 10),
    safeStop: record.safeStop !== false,
    backgroundOnly: record.backgroundOnly === true,
    askBeforeForeground: record.askBeforeForeground !== false,
  }
}

export async function readSettings(): Promise<DesktopSettings> {
  const parsed = await postRoute('/settings', {})
  if (!isRecord(parsed) || !('settings' in parsed)) {
    throw new DesktopApiError('Malformed settings response')
  }
  return parseSettings(parsed.settings)
}

export async function writeSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings> {
  const parsed = await postRoute('/settings', patch as Record<string, unknown>)
  if (!isRecord(parsed) || !('settings' in parsed)) {
    throw new DesktopApiError('Malformed settings response')
  }
  return parseSettings(parsed.settings)
}

/**
 * Subscribes to run events. Each subscription is guarded independently so a
 * failure of the second cannot leak the first: every successful
 * subscription is always unsubscribed by the returned cleanup.
 */
export function subscribeToRunEvents(handler: (data: { runId?: string }) => void): () => void {
  const offs: Array<() => void> = []
  try {
    const sdk = getSDK()
    try {
      offs.push(sdk.events.subscribe('desktop_run_step', handler))
    } catch {
      /* first channel unavailable; the other may still work */
    }
    try {
      offs.push(sdk.events.subscribe('desktop_run_finished', handler))
    } catch {
      /* second channel unavailable */
    }
  } catch {
    /* SDK unavailable: no subscriptions to clean up */
  }
  return () => {
    for (const off of offs) {
      try {
        off()
      } catch {
        /* ignore cleanup failures */
      }
    }
  }
}
