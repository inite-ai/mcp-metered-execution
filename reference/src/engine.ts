/**
 * Metered execution, without the protocol: a program, a grant, a budget in;
 * an output and a receipt out. `server.ts` puts it on the wire.
 *
 * Here: the check before anything runs, and the executions that are kept.
 * The sandbox and the receipt are `execution.ts`; the vocabulary is `model.ts`.
 *
 * Follows seps/0000-metered-execution.md, revision 0.1.0.
 */
import type { QuickJSWASMModule } from 'quickjs-emscripten'
import { Execution } from './execution.ts'
import { DIMENSIONS, ExecutionRejected, NUMERIC, micros, type Admitted, type Effect, type ExecutionResult, type ExecutorSettings, type HostTool, type Money, type RunParams } from './model.ts'

export * from './model.ts'

/** What a server needs from an executor, wherever the sandbox runs. */
export interface Executor {
  capability(): Record<string, unknown>
  get(executionId: string, caller: string): ExecutionResult
  run(params: RunParams, who: { caller: string; signal?: AbortSignal }): Promise<ExecutionResult>
}

/** The settings object a server advertises under the extension identifier. */
export function capabilityOf(settings: ExecutorSettings): Record<string, unknown> {
  return {
    runtimes: ['javascript'],
    dimensions: settings.dimensions,
    effects: settings.effects,
    trace: ['none', 'digest', 'full'],
    receiptTtlMs: settings.receiptTtlMs,
    maxProgramBytes: settings.maxProgramBytes,
  }
}

/** The grant against the tools the caller may call: every tool known, every class granted. */
function admitTools(params: RunParams, settings: ExecutorSettings, resolve: (name: string) => HostTool | undefined): { tools: Map<string, HostTool>; prepareOnly: Set<string> } {
  const granted = params.grant.effects ?? ['read']
  const notOffered = granted.filter((e) => !settings.effects.includes(e))
  if (notOffered.length) throw new ExecutionRejected('effect_not_offered', `Not offered: ${notOffered.join(', ')}.`, { effects: notOffered })

  const tools = new Map<string, HostTool>()
  const prepareOnly = new Set<string>()
  const unknown: string[] = []
  const overreach: { name: string; effect: Effect }[] = []
  for (const name of Object.keys(params.grant.tools)) {
    const t = resolve(name)
    if (!t) unknown.push(name)
    else if (params.grant.tools[name]!.prepare) (tools.set(name, t), prepareOnly.add(name))
    else if (!granted.includes(t.effect)) overreach.push({ name, effect: t.effect })
    else tools.set(name, t)
  }
  if (unknown.length) throw new ExecutionRejected('unknown_tool', `Unknown tools: ${unknown.join(', ')}.`, { tools: unknown })
  if (overreach.length)
    throw new ExecutionRejected('effect_not_granted', `The grant's effects do not cover: ${overreach.map((t) => `${t.name} (${t.effect})`).join(', ')}.`, { tools: overreach })
  return { tools, prepareOnly }
}

/**
 * The check that happens before anything runs. It throws ExecutionRejected, or
 * answers what the execution may do: nothing in between, and nothing has run.
 */
function admit(params: RunParams, settings: ExecutorSettings, resolve: (name: string) => HostTool | undefined): Admitted {
  if (params.runtime !== 'javascript') throw new ExecutionRejected('unknown_runtime', `Runtime "${params.runtime}" is not offered.`)
  if (Buffer.byteLength(params.program, 'utf8') > settings.maxProgramBytes) throw new ExecutionRejected('program_too_large', `The program exceeds ${settings.maxProgramBytes} bytes.`)
  const { tools, prepareOnly } = admitTools(params, settings, resolve)

  const budget = params.budget ?? {}
  const strangers = Object.keys(budget).filter(
    (k) => !(DIMENSIONS as readonly string[]).includes(k) || (k === 'cost' && !settings.dimensions.cost) || (k === 'computeUnits' && !settings.dimensions.computeUnits),
  )
  if (strangers.length) throw new ExecutionRejected('unsupported_dimension', `Not metered here: ${strangers.join(', ')}.`, { dimensions: strangers })

  const limit = {} as Admitted['limit']
  for (const d of NUMERIC) {
    const dim = settings.dimensions[d]
    const asked = budget[d]
    if (asked !== undefined && (typeof asked !== 'number' || !Number.isFinite(asked) || asked < 0))
      throw new ExecutionRejected('unsupported_dimension', `budget.${d} must be a non-negative number.`, { dimensions: [d] })
    limit[d] = Math.min(asked ?? dim.default ?? dim.max, dim.max)
  }
  const stepDim = settings.dimensions.computeUnits
  let stepLimit: number | undefined
  if (stepDim) {
    const asked = budget.computeUnits
    if (asked !== undefined && (typeof asked !== 'number' || !Number.isInteger(asked) || asked < 0))
      throw new ExecutionRejected('unsupported_dimension', 'budget.computeUnits must be a non-negative integer.', { dimensions: ['computeUnits'] })
    stepLimit = Math.min((asked as number | undefined) ?? stepDim.default ?? stepDim.max, stepDim.max)
  }
  const costDim = settings.dimensions.cost
  // Steps are sold only where cost is metered: a price with no currency is no price.
  const stepPrice = stepDim?.price && costDim ? micros(stepDim.price) : BigInt(0)
  let costLimit = BigInt(0)
  if (costDim) {
    const asked = budget.cost as Money | undefined
    if (asked !== undefined && asked.currency !== costDim.currency) throw new ExecutionRejected('unsupported_dimension', `Cost is metered in ${costDim.currency}.`, { dimensions: ['cost'] })
    const max = micros(costDim.max)
    const want = asked !== undefined ? micros(asked.amount) : micros(costDim.default ?? costDim.max)
    costLimit = want < max ? want : max
  }
  return { tools, prepareOnly, limit, ...(stepLimit !== undefined ? { stepLimit } : {}), stepPrice, costLimit, trace: params.trace ?? 'digest' }
}

interface Entry {
  snapshot(): ExecutionResult
  expiresAt?: number
}

export class MeteredExecutor implements Executor {
  private readonly store = new Map<string, Entry>()

  constructor(
    readonly settings: ExecutorSettings,
    /** The tool a caller may call directly, or undefined. Authorization lives here. */
    readonly resolveTool: (name: string, caller: string) => HostTool | undefined,
    /** The interpreter: `loadQuickJS` from ./quickjs.ts, or a host's own build of it. */
    readonly load: () => Promise<QuickJSWASMModule>,
  ) {}

  capability(): Record<string, unknown> {
    return capabilityOf(this.settings)
  }

  get(executionId: string, caller: string): ExecutionResult {
    this.sweep()
    const e = this.store.get(caller + '\u0000' + executionId)
    if (!e) throw new ExecutionRejected('unknown_execution', `No execution "${executionId}".`)
    return e.snapshot()
  }

  private sweep(): void {
    const now = Date.now()
    this.store.forEach((e, k) => {
      if (e.expiresAt !== undefined && e.expiresAt <= now) this.store.delete(k)
    })
  }

  /** Everything that can reject the request happens before this first yields. */
  async run(params: RunParams, who: { caller: string; signal?: AbortSignal }): Promise<ExecutionResult> {
    const admitted = admit(params, this.settings, (name) => this.resolveTool(name, who.caller))
    this.sweep()
    const key = who.caller + '\u0000' + params.executionId
    if (this.store.has(key)) throw new ExecutionRejected('duplicate_execution', `Execution "${params.executionId}" already exists. Read it with execution/get.`)

    const execution = new Execution(params, admitted, this.settings)
    const entry: Entry = { snapshot: () => execution.snapshot() }
    this.store.set(key, entry)
    const result = await execution.run(this.load, who.signal)
    entry.expiresAt = Date.now() + this.settings.receiptTtlMs
    return result
  }
}
