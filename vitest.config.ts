import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html'],
      reportsDirectory: './coverage',
      include: ['runtime.ts', 'worker.ts', 'ipc-storage.ts', 'desktop/**/*.ts', 'uia/**/*.ts'],
      exclude: ['test/**', 'dist/**', 'node_modules/**'],
    },
  },
})
