/**
 * The same executor with the sandbox on a worker thread, one thread per execution.
 *
 * Two reasons to use it on a server that does anything else. A program that computes without calling
 * a tool occupies the thread it runs on until its wall time is up; here that is not the thread that
 * serves requests. And a limit enforced from inside the interpreter depends on the interpreter giving
 * control back; here the thread is ended from outside when it does not.
 *
 * Tools still run on the main thread, with the caller's own authorization, exactly as for tools/call.
 *
 * How a thread is started is the host's: a file beside this one (`threadFromFile` in ./spawn.ts), or
 * code a bundler has already made into a string. What runs on it is `serve` from ./thread.ts.
 */
import type { Worker } from 'node:worker_threads'
import { ExecutionRejected, capabilityOf, type Disposition, type ExecutionResult, type Executor, type ExecutorSettings, type HostTool, type RunParams } from './engine.ts'

/** How long past its wall time an execution may take to stop by itself before its thread is ended. */
const GRACE_MS = 1_000

interface Entry {
  result: ExecutionResult | undefined
  startedAt: number
  expiresAt?: number
}
type FromWorker =
  | { type: 'accepted'; snapshot: ExecutionResult }
  | { type: 'call'; id: number; name: string; simulate?: boolean; args: string; snapshot: ExecutionResult }
  | { type: 'done'; result: ExecutionResult }
  | { type: 'rejected'; reason: string; message: string; data?: Record<string, unknown> }
  | { type: 'crashed'; message: string }

/** What a thread is started with: the execution it runs, and how much memory the thread itself may hold. */
export interface ThreadStart {
  workerData: unknown
  resourceLimits: { maxOldGenerationSizeMb: number }
}

export class IsolatedExecutor implements Executor {
  private readonly store = new Map<string, Entry>()

  constructor(
    readonly settings: ExecutorSettings,
    readonly resolveTool: (name: string, caller: string) => HostTool | undefined,
    /** Starts the thread that runs one execution. */
    readonly spawn: (start: ThreadStart) => Worker,
  ) {}

  capability(): Record<string, unknown> {
    return capabilityOf(this.settings)
  }

  get(executionId: string, caller: string): ExecutionResult {
    this.sweep()
    const e = this.store.get(caller + '\u0000' + executionId)
    if (!e?.result) throw new ExecutionRejected('unknown_execution', `No execution "${executionId}".`)
    const r = e.result
    return r.status === 'running' ? { ...r, receipt: { ...r.receipt, usage: { ...r.receipt.usage, wallTimeMs: Date.now() - e.startedAt } } } : r
  }

  private sweep(): void {
    const now = Date.now()
    this.store.forEach((e, k) => {
      if (e.expiresAt !== undefined && e.expiresAt <= now) this.store.delete(k)
    })
  }

  run(params: RunParams, who: { caller: string; signal?: AbortSignal }): Promise<ExecutionResult> {
    this.sweep()
    const key = who.caller + '\u0000' + params.executionId
    if (this.store.has(key)) return Promise.reject(new ExecutionRejected('duplicate_execution', `Execution "${params.executionId}" already exists. Read it with execution/get.`))
    const entry: Entry = { result: undefined, startedAt: Date.now() }
    this.store.set(key, entry)

    const tools = new Map<string, HostTool>()
    const scratch = new Map<string, unknown>()
    const meta: Record<string, unknown> = {}
    for (const name of Object.keys(params.grant.tools)) {
      const t = this.resolveTool(name, who.caller)
      if (!t) continue
      tools.set(name, t)
      meta[name] = { effect: t.effect, requiresApproval: t.requiresApproval, price: t.price, atomic: t.atomic, simulates: t.simulate !== undefined }
    }

    const asked = params.budget?.wallTimeMs
    const max = this.settings.dimensions.wallTimeMs.max
    const wall = Math.min(typeof asked === 'number' && asked >= 0 ? asked : (this.settings.dimensions.wallTimeMs.default ?? max), max)
    const memoryMb = Math.ceil(this.settings.dimensions.memoryBytes.max / (1 << 20))

    return new Promise<ExecutionResult>((resolve, reject) => {
      const worker = this.spawn({
        workerData: { settings: this.settings, params, caller: who.caller, tools: meta },
        // The interpreter's memory lives outside the JavaScript heap; this bounds what the thread itself may hold.
        resourceLimits: { maxOldGenerationSizeMb: 64 + memoryMb },
      })
      const abort = new AbortController()
      let settled = false
      const finish = (result?: ExecutionResult, error?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(kill)
        who.signal?.removeEventListener('abort', onAbort)
        abort.abort()
        void worker.terminate()
        if (result) {
          entry.result = result
          entry.expiresAt = Date.now() + this.settings.receiptTtlMs
          resolve(result)
        } else {
          this.store.delete(key)
          reject(error!)
        }
      }
      /** The thread is gone and said nothing final: the last thing it reported, closed from outside. */
      const closed = (reason: string, message: string, dimension?: string): ExecutionResult | undefined => {
        const last = entry.result
        if (!last) return undefined
        const { effects, usage } = last.receipt
        const disposition: Disposition = usage.toolCalls === 0 ? 'not_executed' : effects.applied + effects.unknown > 0 ? 'failed_after_effects' : 'failed_no_effects'
        return {
          executionId: last.executionId,
          status: dimension ? 'budget_exhausted' : 'failed',
          error: { reason, message, ...(dimension ? { dimension } : {}) },
          receipt: { ...last.receipt, disposition, usage: { ...usage, wallTimeMs: Date.now() - entry.startedAt } },
        }
      }
      const kill = setTimeout(() => {
        const r = closed('budget_exhausted', 'The wallTimeMs budget ran out.', 'wallTimeMs')
        finish(r, r ? undefined : new Error('The execution did not start.'))
      }, wall + GRACE_MS)
      const onAbort = () => worker.postMessage({ type: 'cancel' })
      who.signal?.addEventListener('abort', onAbort, { once: true })
      if (who.signal?.aborted) onAbort()

      worker.on('message', (m: FromWorker) => {
        if (settled) return
        if (m.type === 'accepted') entry.result = m.snapshot
        else if (m.type === 'done') finish(m.result)
        else if (m.type === 'rejected') finish(undefined, new ExecutionRejected(m.reason, m.message, m.data))
        else if (m.type === 'crashed') finish(closed('internal', m.message), new Error(m.message))
        else {
          entry.result = m.snapshot
          const reply = (body: { ok?: string; error?: string }) => void (settled || worker.postMessage({ type: 'result', id: m.id, ...body }))
          Promise.resolve()
            .then((): Promise<unknown> => {
              const args = JSON.parse(m.args) as Record<string, unknown>
              return m.simulate ? tools.get(m.name)!.simulate!(args, abort.signal, scratch) : tools.get(m.name)!.call(args, abort.signal)
            })
            .then(
              (r) => reply({ ok: JSON.stringify(r) }),
              (e: unknown) => reply({ error: e instanceof Error ? e.message : String(e) }),
            )
        }
      })
      worker.on('error', (e: Error) => finish(closed('internal', e.message), e))
      worker.on('exit', () => finish(closed('internal', 'The execution thread ended without a result.'), new Error('The execution thread ended without a result.')))
    })
  }
}
