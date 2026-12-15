import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createToolRegistry } = require('../desktop/tool-registry.ts') as {
  createToolRegistry: <Context, Result>(
    handlers: Record<string, (context: Context) => Promise<Result> | Result>,
    fallback: (name: string, context: Context) => Result
  ) => {
    register(name: string, handler: (context: Context) => Promise<Result> | Result): unknown
    has(name: string): boolean
    names(): string[]
    dispatch(name: string, context: Context): Promise<Result>
  }
}

describe('tool registry', () => {
  it('dispatches handlers by tool name and passes the context object', async () => {
    const registry = createToolRegistry<{ toolName: string; value?: number }, { instruction: string }>(
      {
        alpha: async (ctx) => ({ instruction: `alpha:${ctx.toolName}` }),
        beta: (ctx) => ({ instruction: `beta:${ctx.value ?? 0}` }),
      },
      (name) => ({ instruction: `missing:${name}` })
    )
    expect(registry.names().sort()).toEqual(['alpha', 'beta'])
    expect(registry.has('alpha')).toBe(true)
    expect(registry.has('missing')).toBe(false)
    await expect(registry.dispatch('alpha', { toolName: 'alpha' })).resolves.toEqual({ instruction: 'alpha:alpha' })
    await expect(registry.dispatch('beta', { toolName: 'beta', value: 7 })).resolves.toEqual({ instruction: 'beta:7' })
    await expect(registry.dispatch('gamma', { toolName: 'gamma' })).resolves.toEqual({ instruction: 'missing:gamma' })
  })
})
