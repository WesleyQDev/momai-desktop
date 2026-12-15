declare module 'node:module' {
  export function createRequire(filename: string): (specifier: string) => any
}

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: string): string
  export function readFileSync(path: string): { toString(encoding?: string): string }
  export function writeFileSync(path: string, data: any, options?: any): void
  export function readdirSync(path: string): string[]
  export function mkdtempSync(prefix: string): string
  export function mkdirSync(path: string, options?: any): any
  export function rmSync(path: string, options?: any): void
  export function existsSync(path: string): boolean
  export function symlinkSync(target: string, path: string, type?: string): void
  export function statSync(path: string): any
  export function utimesSync(path: string, atime: Date | number, mtime: Date | number): void
  export function readFile(path: string, encoding: string): Promise<string>
  export function writeFile(path: string, data: unknown): Promise<void>
}

declare module 'node:os' {
  export function tmpdir(): string
}

declare module 'node:path' {
  export function join(...parts: string[]): string
  export function resolve(...parts: string[]): string
  export function dirname(path: string): string
  export function basename(path: string): string
  export function extname(path: string): string
  export function isAbsolute(path: string): boolean
  export const sep: string
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string
}

declare module 'node:child_process' {
  export function spawnSync(command: string, args?: string[], options?: any): {
    status: number | null
    stdout: any
    stderr: any
    error?: any
  }
}

interface ImportMeta {
  url: string
}
