import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * Backend tests run in the default node environment; UI tests opt into
 * jsdom per file with `// @vitest-environment jsdom`. The host-provided
 * `momai:sdk` module is aliased to a test stub (production builds keep it
 * external via the host loader).
 */
export default defineConfig({
  resolve: {
    alias: {
      'momai:sdk': fileURLToPath(new URL('./test/momai-sdk-stub.ts', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html'],
      reportsDirectory: './coverage',
      include: ['runtime.ts', 'worker.ts', 'ipc-storage.ts', 'desktop/**/*.ts', 'uia/**/*.ts'],
      exclude: ['test/**', 'dist/**', 'node_modules/**'],
    },
  },
})
