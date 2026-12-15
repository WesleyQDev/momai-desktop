/**
 * Translates a run status for user-facing labels. Unknown statuses get a
 * neutral localized fallback instead of leaking the raw backend token.
 */
export type StatusChipKind = 'active' | 'done' | 'stopped' | 'error' | 'unknown'

export function runStatusLabel(status: string, t: (key: string) => string): string {
  if (status === 'active') return t('run.active')
  if (status === 'done') return t('run.done')
  if (status === 'error') return t('run.error')
  if (status === 'stopped') return t('run.stopped')
  return t('run.statusUnknown')
}

export function runStatusChipKind(status: string): StatusChipKind {
  if (status === 'active') return 'active'
  if (status === 'done') return 'done'
  if (status === 'error') return 'error'
  if (status === 'stopped') return 'stopped'
  return 'unknown'
}
