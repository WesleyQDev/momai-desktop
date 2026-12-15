// Minimal declarations for the local typecheck of the runtimes (executed by
// the Node embedded in Electron, which runs .ts natively via type stripping).
// Types only for `tsc`; this file is not bundled and is never executed.

interface BufferLike {
  length: number
  [index: number]: number
  toString(encoding?: string): string
  equals?(other: BufferLike): boolean
}

declare function require(id: string): any
declare namespace require {
  var cache: Record<string, any>
}
declare var module: { exports: any }
declare var process: {
  env: Record<string, string | undefined>
  platform: string
  argv: string[]
  pid: number
  execPath: string
  cwd(): string
  send?(message: unknown): boolean
  on?(event: string, listener: (...args: any[]) => void): unknown
  exit?(code?: number): never
}
declare var __dirname: string
declare var __filename: string
declare var console: {
  log(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
  debug?(...args: unknown[]): void
}
declare var Buffer: {
  alloc(size: number): BufferLike
  from(data: unknown, encoding?: string): BufferLike
  isBuffer?(obj: unknown): boolean
  byteLength(data: unknown, encoding?: string): number
}
declare var TextDecoder: new (encoding?: string) => { decode(input: unknown): string }
declare var fetch: (input: string, init?: Record<string, unknown>) => Promise<any>
declare var AbortController: new () => { signal: any; abort(): void }
declare function setTimeout(cb: (...args: any[]) => void, ms?: number): any
declare function clearTimeout(t: any): void
declare function setInterval(cb: (...args: any[]) => void, ms?: number): any
declare function clearInterval(t: any): void
