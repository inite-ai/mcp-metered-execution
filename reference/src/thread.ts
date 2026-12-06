/** The thread's side of isolated.ts: one execution, then the thread ends. */
import { parentPort, workerData } from 'node:worker_threads'
import type { QuickJSWASMModule } from 'quickjs-emscripten'
import { ExecutionRejected, MeteredExecutor, own, type ExecutorSettings, type HostTool, type RunParams, type Simulated, type ToolResult } from './engine.ts'

interface Start {
  settings: ExecutorSettings
  params: RunParams
  caller: string
  tools: Record<string, Pick<HostTool, 'effect' | 'requiresApproval' | 'price' | 'atomic'> & { simulates?: boolean }>
}

/** Runs the execution this thread was started with. `load` is the interpreter. */
export function serve(load: () => Promise<QuickJSWASMModule>): void {
  const { settings, params, caller, tools } = workerData as Start
  const port = parentPort!
  const waiting = new Map<number, { resolve: (r: never) => void; reject: (e: Error) => void }>()
  const cancel = new AbortController()
  let seq = 0

  const resolve = (name: string): HostTool | undefined => {
    const meta = own(tools, name)
    if (!meta) return undefined
    // The tool itself stays on the main thread; `simulate` asks for it there, where the execution's scratch is.
    const ask = <T>(simulate: boolean, args: Record<string, unknown>) =>
      new Promise<T>((resolve, reject) => {
        const id = ++seq
        waiting.set(id, { resolve: resolve as (r: never) => void, reject })
        // The record of this call already exists, so the snapshot that travels with it counts it.
        port.postMessage({ type: 'call', id, name, simulate, args: JSON.stringify(args), snapshot: executor.get(params.executionId, caller) })
      })
    const { simulates, ...rest } = meta
    return { ...rest, call: (args) => ask<ToolResult>(false, args), ...(simulates ? { simulate: (args) => ask<Simulated>(true, args) } : {}) }
  }
  const executor: MeteredExecutor = new MeteredExecutor(settings, resolve, load)

  port.on('message', (m: { type: 'result'; id: number; ok?: string; error?: string } | { type: 'cancel' }) => {
    if (m.type === 'cancel') return cancel.abort()
    const w = waiting.get(m.id)
    waiting.delete(m.id)
    if (m.error !== undefined) w?.reject(new Error(m.error))
    else w?.resolve(JSON.parse(m.ok!) as never)
  })

  const running = executor.run(params, { caller, signal: cancel.signal })
  try {
    // Everything that can reject a request happens before run() first yields.
    port.postMessage({ type: 'accepted', snapshot: executor.get(params.executionId, caller) })
  } catch {
    // quiet: a request that was rejected has no execution to report; `running` below carries the rejection
  }
  running.then(
    (result) => port.postMessage({ type: 'done', result }),
    (e: unknown) =>
      port.postMessage(
        e instanceof ExecutionRejected ? { type: 'rejected', reason: e.reason, message: e.message, data: e.data } : { type: 'crashed', message: e instanceof Error ? e.message : String(e) },
      ),
  ).finally(() => port.close())
}
