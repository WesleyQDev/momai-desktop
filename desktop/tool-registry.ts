/* Small dispatch registry shared by the desktop runtime: handlers are keyed by
   tool name and receive one context object, so per-tool code stays independent
   instead of growing a monolithic if-chain. Pure (no I/O) and host-agnostic. */

type ToolHandler<Context, Result> = (context: Context) => Promise<Result> | Result

function buildToolRegistry<Context, Result>(
  handlers: Record<string, ToolHandler<Context, Result>>,
  fallback: (name: string, context: Context) => Result
) {
  const entries = new Map<string, ToolHandler<Context, Result>>()
  const registry = {
    register(name: string, handler: ToolHandler<Context, Result>) {
      entries.set(name, handler)
      return registry
    },
    has(name: string) {
      return entries.has(name)
    },
    names() {
      return Array.from(entries.keys())
    },
    async dispatch(name: string, context: Context): Promise<Result> {
      const handler = entries.get(name)
      if (!handler) return fallback(name, context)
      return await handler(context)
    },
  }
  for (const [name, handler] of Object.entries(handlers)) entries.set(name, handler)
  return registry
}

module.exports = {
  createToolRegistry: buildToolRegistry,
}
