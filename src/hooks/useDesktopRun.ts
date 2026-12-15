/**
 * Live desktop-run state: polls the worker routes and refreshes on run
 * events, so the page timeline follows the chat execution in real time.
 *
 * Race safety: every fetch carries a sequence token plus the run id it was
 * started for; a response is applied only when it is still the latest
 * request for the current id, so a slow earlier poll can never overwrite a
 * newer run. Polling stops on terminal status and pauses while the
 * document is hidden.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getRun,
  listRuns,
  stopRun,
  subscribeToRunEvents,
  type DesktopRunDetail,
  type DesktopRunSummary,
} from '../services/desktop-api'

const POLL_MS = 2000
const TERMINAL_STATUSES = new Set(['done', 'error', 'stopped'])

export function isTerminalStatus(status: string | undefined | null): boolean {
  return !!status && TERMINAL_STATUSES.has(status)
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error || 'Unknown error')
}

function documentHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden === true
}

export function useDesktopRuns(options?: { isActive?: boolean }) {
  const isActive = options?.isActive ?? true
  const [runs, setRuns] = useState<DesktopRunSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const seqRef = useRef(0)

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current
    try {
      const next = await listRuns(20)
      if (seq !== seqRef.current) return
      setRuns(next)
      setError(null)
    } catch (err) {
      if (seq !== seqRef.current) return
      setError(errorMessage(err))
    } finally {
      if (seq === seqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isActive) return
    void refresh()
    const timer = setInterval(() => {
      if (documentHidden()) return
      void refresh()
    }, POLL_MS * 3)
    const off = subscribeToRunEvents(() => void refresh())
    const onVisibility = () => {
      if (!documentHidden()) void refresh()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      seqRef.current += 1
      clearInterval(timer)
      off()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [refresh, isActive])

  return { runs, loading, error, refresh }
}

export function useDesktopRun(runId: string | null) {
  const [run, setRun] = useState<DesktopRunDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)
  const runIdRef = useRef(runId)
  runIdRef.current = runId
  const seqRef = useRef(0)
  const terminalRef = useRef(false)

  const refresh = useCallback(async () => {
    const id = runIdRef.current
    if (!id) {
      setRun(null)
      setLoading(false)
      return
    }
    const seq = ++seqRef.current
    try {
      const detail = await getRun(id)
      if (seq !== seqRef.current || runIdRef.current !== id) return
      setRun(detail)
      setError(null)
    } catch (err) {
      if (seq !== seqRef.current || runIdRef.current !== id) return
      setError(errorMessage(err))
    } finally {
      if (seq === seqRef.current && runIdRef.current === id) setLoading(false)
    }
  }, [])

  // A new run id invalidates any in-flight fetch and clears the previous
  // run immediately, so consumers never render a stale record.
  useEffect(() => {
    seqRef.current += 1
    terminalRef.current = false
    setRun(null)
    setError(null)
    setStopError(null)
    setLoading(!!runId)
    void refresh()
  }, [runId, refresh])

  useEffect(() => {
    terminalRef.current = isTerminalStatus(run?.status)
  }, [run?.status])

  useEffect(() => {
    if (!runId) return
    const timer = setInterval(() => {
      if (terminalRef.current || documentHidden()) return
      void refresh()
    }, POLL_MS)
    const off = subscribeToRunEvents((data) => {
      if (terminalRef.current) return
      if (!data || !data.runId || data.runId === runIdRef.current) void refresh()
    })
    const onVisibility = () => {
      if (!terminalRef.current && !documentHidden()) void refresh()
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      clearInterval(timer)
      off()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [runId, refresh])

  const stop = useCallback(async () => {
    const id = runIdRef.current
    if (!id) return false
    setStopping(true)
    setStopError(null)
    try {
      const ok = await stopRun(id)
      await refresh()
      return ok
    } catch (err) {
      if (runIdRef.current === id) setStopError(errorMessage(err))
      return false
    } finally {
      if (runIdRef.current === id) setStopping(false)
    }
  }, [refresh])

  return { run, loading, error, stopping, stopError, refresh, stop }
}
