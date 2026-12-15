/**
 * Runtime stand-in for the host-provided `momai:sdk` module, aliased by
 * vitest.config.mts. Tests install a fake SDK on
 * `globalThis.__momaiSdkMock`; without one, getSDK throws like a missing
 * host bridge, which production code already guards against.
 */
type AnyRecord = Record<string, unknown>

export function getSDK(): AnyRecord {
  const sdk = (globalThis as AnyRecord).__momaiSdkMock
  if (!sdk) throw new Error('momai:sdk mock not installed in test')
  return sdk as AnyRecord
}

export function useExtensionVisibility(propIsActive?: boolean): boolean {
  return propIsActive ?? true
}
