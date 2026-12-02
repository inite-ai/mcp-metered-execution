/** The worker side of isolated.ts: one execution, then the thread ends. */
import { parentPort, workerData } from 'node:worker_threads'
import { ExecutionRejected, MeteredExecutor, type ExecutorSettings, type HostTool, type RunParams, type ToolResult } from './engine.ts'

interface Start {
  settings: ExecutorSettings
  params: RunParams
  caller: string
  tools: Record<string, Pick<HostTool, 'effect' | 'requiresApproval' | 'price' | 'atomic'>>
}
const { settings, params, caller, tools } = workerData as Start
const port = parentPort!
const waiting = new Map<number, { resolve: (r: ToolResult) => void; reject: (e: Error) => void }>()
const cancel = new AbortController()
let seq = 0

const executor: MeteredExecutor = new MeteredExecutor(settings, (name) => {
  const meta = tools[name]
  if (!meta) return undefined
  return {
    ...meta,
    call: (args) =>
      new Promise<ToolResult>((resolve, reject) => {
        const id = ++seq
        waiting.set(id, { resolve, reject })
        // The record of this call already exists, so the snapshot that travels with it counts it.
        port.postMessage({ type: 'call', id, name, args: JSON.stringify(args), snapshot: executor.get(params.executionId, caller) })
      }),
  }
})

port.on('message', (m: { type: 'result'; id: number; ok?: string; error?: string } | { type: 'cancel' }) => {
  if (m.type === 'cancel') return cancel.abort()
  const w = waiting.get(m.id)
  waiting.delete(m.id)
  if (m.error !== undefined) w?.reject(new Error(m.error))
  else w?.resolve(JSON.parse(m.ok!) as ToolResult)
})

const running = executor.run(params, { caller, signal: cancel.signal })
try {
  // Everything that can reject a request happens before run() first yields.
  port.postMessage({ type: 'accepted', snapshot: executor.get(params.executionId, caller) })
} catch {}
running.then(
  (result) => port.postMessage({ type: 'done', result }),
  (e: unknown) =>
    port.postMessage(
      e instanceof ExecutionRejected ? { type: 'rejected', reason: e.reason, message: e.message, data: e.data } : { type: 'crashed', message: e instanceof Error ? e.message : String(e) },
    ),
).finally(() => port.close())
