import { MeteredExecutor, type ExecutionResult } from '../../reference/src/engine.ts'
import { loadQuickJS } from '../../reference/src/quickjs.ts'
import { buildTools, type ToolDef, type World } from './data.ts'

/** What a program in the benchmark may spend. The host sets this; the model does not see a way to change it. */
export const BUDGET = { toolCalls: 300, wallTimeMs: 20_000, outputBytes: 16_384 }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * `latencyMs` is how long every tool call takes, wherever it is made from: a direct call waits it
 * in the harness, a call inside a program waits it inside the executor. Zero is the published run.
 */
export function executorFor(world: World, unconnected: ToolDef[] = [], latencyMs = 0) {
  const tools = buildTools(world)
  for (const d of unconnected)
    tools.host.set(d.name, { effect: 'read', call: async () => ({ isError: true, content: [{ type: 'text', text: `${d.name} is not connected in this workspace.` }] }) })
  if (latencyMs > 0)
    for (const [name, t] of tools.host)
      tools.host.set(name, { ...t, call: async (args, signal) => (await sleep(latencyMs), t.call(args, signal)) })
  const executor = new MeteredExecutor(
    { dimensions: { wallTimeMs: { max: 30_000 }, toolCalls: { max: 300 }, outputBytes: { max: 16_384 }, memoryBytes: { max: 64 << 20 } }, effects: ['read'], receiptTtlMs: 60_000, maxProgramBytes: 65_536 },
    (name) => tools.host.get(name),
    loadQuickJS,
  )
  const grant = { effects: ['read' as const], tools: Object.fromEntries([...tools.host.keys()].map((name) => [name, {}])) }
  const run = (program: string, input?: unknown): Promise<ExecutionResult> =>
    executor.run({ executionId: crypto.randomUUID(), runtime: 'javascript', program, input, grant, budget: BUDGET }, { caller: 'bench' })
  return { ...tools, run }
}
