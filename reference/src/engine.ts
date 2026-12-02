/**
 * Metered execution, without the protocol: a program, a grant, a budget in;
 * an output and a receipt out. `server.ts` puts it on the wire.
 *
 * Follows seps/0000-metered-execution.md, revision 0.1.0.
 */
import { createHash } from 'node:crypto'
import { getQuickJS, type QuickJSContext, type QuickJSDeferredPromise, type QuickJSHandle } from 'quickjs-emscripten'

export const EXTENSION_ID = 'ai.inite/metered-execution'

export type Effect = 'read' | 'write' | 'destructive'
export type TraceLevel = 'none' | 'digest' | 'full'
export type Status = 'completed' | 'failed' | 'budget_exhausted' | 'cancelled' | 'running'
export type Disposition = 'completed' | 'not_executed' | 'failed_no_effects' | 'failed_after_effects'
export type Outcome = 'ok' | 'tool_error' | 'protocol_error' | 'denied' | 'unknown'
export type Applied = 'yes' | 'no' | 'unknown'

export interface Money {
  amount: string
  currency: string
}

export interface ToolResult {
  content?: unknown[]
  structuredContent?: unknown
  isError?: boolean
}

/** A tool as the executor sees it. */
export interface HostTool {
  effect: Effect
  /** The server's policy asks for a user's approval before this tool runs. */
  requiresApproval?: boolean
  /** The most one call can cost, a decimal in the executor's currency. */
  price?: string
  /** An error from this tool means nothing was applied. */
  atomic?: boolean
  call(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolResult>
}

interface Dim {
  max: number
  default?: number
}

export interface ExecutorSettings {
  dimensions: {
    wallTimeMs: Dim
    toolCalls: Dim
    outputBytes: Dim
    memoryBytes: Dim
    cost?: { max: string; default?: string; currency: string }
  }
  effects: Effect[]
  receiptTtlMs: number
  maxProgramBytes: number
}

export interface RunParams {
  executionId: string
  runtime: string
  program: string
  input?: unknown
  grant: {
    effects?: Effect[]
    tools: Record<string, { maxCalls?: number; approved?: boolean }>
  }
  budget?: Record<string, unknown>
  trace?: TraceLevel
}

export interface CallRecord {
  seq: number
  tool: string
  effect?: Effect
  outcome: Outcome
  applied?: Applied
  argumentsDigest?: string
  arguments?: unknown
  durationMs?: number
  resultBytes?: number
  cost?: Money
}

interface Amounts {
  wallTimeMs: number
  toolCalls: number
  outputBytes: number
  memoryBytes: number
  cost?: Money
}

export interface Receipt {
  disposition?: Disposition
  programDigest: string
  limits: Amounts
  usage: Amounts
  effects: { applied: number; unknown: number; notApplied: number }
  trace: TraceLevel
  calls?: CallRecord[]
}

export interface ExecutionResult {
  executionId: string
  status: Status
  output?: unknown
  error?: { reason: string; message: string; dimension?: string; seq?: number }
  receipt: Receipt
}

/** Nothing ran. Becomes a JSON-RPC error with `data.reason`. */
export class ExecutionRejected extends Error {
  constructor(
    readonly reason: string,
    message: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

const sha256 = (s: string) => 'sha256:' + createHash('sha256').update(s, 'utf8').digest('hex')

/** RFC 8785 for the values JSON.parse produces: sorted keys, ECMAScript numbers. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']'
  const o = v as Record<string, unknown>
  return (
    '{' +
    Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonicalJson(o[k]))
      .join(',') +
    '}'
  )
}

// Money is counted in millionths, as integers: sums of decimals do not drift.
const MICRO = 1_000_000n
function micros(amount: string): bigint {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(amount)
  if (!m) throw new ExecutionRejected('unsupported_dimension', `"${amount}" is not a decimal amount with at most six places.`)
  return BigInt(m[1]!) * MICRO + BigInt((m[2] ?? '').padEnd(6, '0'))
}
function decimal(u: bigint): string {
  const frac = (u % MICRO).toString().padStart(6, '0').replace(/0+$/, '')
  return (u / MICRO).toString() + (frac ? '.' + frac : '')
}

const DIMENSIONS = ['wallTimeMs', 'toolCalls', 'outputBytes', 'memoryBytes', 'cost'] as const
const NUMERIC = ['wallTimeMs', 'toolCalls', 'outputBytes', 'memoryBytes'] as const

/** Runs inside the sandbox. `__host` answers a string when it refuses, a promise when it dispatched. */
const BOOTSTRAP = `
globalThis.__run = async (main, inputJson) => {
  const host = __host, remaining = __remaining
  const tools = Object.freeze({
    call: async (name, args) => {
      const r = host(String(name), JSON.stringify(args === undefined ? {} : args))
      const o = JSON.parse(typeof r === 'string' ? r : await r)
      if (o.err) { const e = new Error(o.err.message); e.code = o.err.code; throw e }
      return o.ok
    },
  })
  const budget = Object.freeze({ remaining: () => JSON.parse(remaining()) })
  try {
    const out = await main({ tools, budget, input: inputJson === undefined ? undefined : JSON.parse(inputJson) })
    return JSON.stringify({ ok: out === undefined ? null : out })
  } catch (e) {
    return JSON.stringify({ err: { message: e instanceof Error ? e.name + ': ' + e.message : String(e), code: e && e.code } })
  }
}
`

interface Entry {
  snapshot(): ExecutionResult
  expiresAt?: number
}

/** What a server needs from an executor, wherever the sandbox runs. */
export interface Executor {
  capability(): Record<string, unknown>
  get(executionId: string, caller: string): ExecutionResult
  run(params: RunParams, who: { caller: string; signal?: AbortSignal }): Promise<ExecutionResult>
}

export class MeteredExecutor implements Executor {
  readonly #store = new Map<string, Entry>()

  constructor(
    readonly settings: ExecutorSettings,
    /** The tool a caller may call directly, or undefined. Authorization lives here. */
    readonly resolveTool: (name: string, caller: string) => HostTool | undefined,
  ) {}

  /** The settings object a server advertises under the extension identifier. */
  capability(): Record<string, unknown> {
    return {
      runtimes: ['javascript'],
      dimensions: this.settings.dimensions,
      effects: this.settings.effects,
      trace: ['none', 'digest', 'full'],
      receiptTtlMs: this.settings.receiptTtlMs,
      maxProgramBytes: this.settings.maxProgramBytes,
    }
  }

  get(executionId: string, caller: string): ExecutionResult {
    this.#sweep()
    const e = this.#store.get(caller + '\u0000' + executionId)
    if (!e) throw new ExecutionRejected('unknown_execution', `No execution "${executionId}".`)
    return e.snapshot()
  }

  #sweep() {
    const now = Date.now()
    for (const [k, e] of this.#store) if (e.expiresAt !== undefined && e.expiresAt <= now) this.#store.delete(k)
  }

  async run(params: RunParams, who: { caller: string; signal?: AbortSignal }): Promise<ExecutionResult> {
    const { settings } = this
    const trace: TraceLevel = params.trace ?? 'digest'

    // ---- The check that happens before anything runs. ----
    if (params.runtime !== 'javascript') throw new ExecutionRejected('unknown_runtime', `Runtime "${params.runtime}" is not offered.`)
    if (Buffer.byteLength(params.program, 'utf8') > settings.maxProgramBytes)
      throw new ExecutionRejected('program_too_large', `The program exceeds ${settings.maxProgramBytes} bytes.`)

    const granted = params.grant.effects ?? ['read']
    const notOffered = granted.filter((e) => !settings.effects.includes(e))
    if (notOffered.length) throw new ExecutionRejected('effect_not_offered', `Not offered: ${notOffered.join(', ')}.`, { effects: notOffered })

    const tools = new Map<string, HostTool>()
    const unknown: string[] = []
    const overreach: { name: string; effect: Effect }[] = []
    for (const name of Object.keys(params.grant.tools)) {
      const t = this.resolveTool(name, who.caller)
      if (!t) unknown.push(name)
      else if (!granted.includes(t.effect)) overreach.push({ name, effect: t.effect })
      else tools.set(name, t)
    }
    if (unknown.length) throw new ExecutionRejected('unknown_tool', `Unknown tools: ${unknown.join(', ')}.`, { tools: unknown })
    if (overreach.length)
      throw new ExecutionRejected('effect_not_granted', `The grant's effects do not cover: ${overreach.map((t) => `${t.name} (${t.effect})`).join(', ')}.`, { tools: overreach })

    const budget = params.budget ?? {}
    const strangers = Object.keys(budget).filter((k) => !(DIMENSIONS as readonly string[]).includes(k) || (k === 'cost' && !settings.dimensions.cost))
    if (strangers.length) throw new ExecutionRejected('unsupported_dimension', `Not metered here: ${strangers.join(', ')}.`, { dimensions: strangers })

    const limit = {} as Record<(typeof NUMERIC)[number], number>
    for (const d of NUMERIC) {
      const dim = settings.dimensions[d]
      const asked = budget[d]
      if (asked !== undefined && (typeof asked !== 'number' || !Number.isFinite(asked) || asked < 0))
        throw new ExecutionRejected('unsupported_dimension', `budget.${d} must be a non-negative number.`, { dimensions: [d] })
      limit[d] = Math.min(asked ?? dim.default ?? dim.max, dim.max)
    }
    const costDim = settings.dimensions.cost
    let costLimit = 0n
    if (costDim) {
      const asked = budget.cost as Money | undefined
      if (asked !== undefined && asked.currency !== costDim.currency)
        throw new ExecutionRejected('unsupported_dimension', `Cost is metered in ${costDim.currency}.`, { dimensions: ['cost'] })
      const max = micros(costDim.max)
      const want = asked !== undefined ? micros(asked.amount) : micros(costDim.default ?? costDim.max)
      costLimit = want < max ? want : max
    }

    this.#sweep()
    const key = who.caller + '\u0000' + params.executionId
    if (this.#store.has(key)) throw new ExecutionRejected('duplicate_execution', `Execution "${params.executionId}" already exists. Read it with execution/get.`)

    // ---- State of this execution. ----
    const calls: CallRecord[] = []
    const perTool = new Map<string, number>()
    const inflight = new Set<number>()
    let dispatched = 0
    let spent = 0n
    let outputBytes = 0
    let memoryPeak = 0
    let wallTimeMs = 0
    let status: Status = 'running'
    let output: unknown
    let error: ExecutionResult['error']
    let lastDispatched: number | undefined
    const startedAt = Date.now()
    const deadline = startedAt + limit.wallTimeMs
    const money = (u: bigint): Money => ({ amount: decimal(u), currency: costDim!.currency })

    const amounts = (v: { wallTimeMs: number; toolCalls: number; outputBytes: number; memoryBytes: number; cost: bigint }): Amounts => ({
      wallTimeMs: v.wallTimeMs,
      toolCalls: v.toolCalls,
      outputBytes: v.outputBytes,
      memoryBytes: v.memoryBytes,
      ...(costDim ? { cost: money(v.cost) } : {}),
    })

    const snapshot = (): ExecutionResult => {
      const effectful = calls.filter((c) => c.outcome !== 'denied' && c.effect !== 'read')
      const count = (a: Applied) => effectful.filter((c) => c.applied === a).length
      const effects = { applied: count('yes'), unknown: count('unknown'), notApplied: count('no') }
      const disposition: Disposition | undefined =
        status === 'running'
          ? undefined
          : status === 'completed'
            ? 'completed'
            : dispatched === 0
              ? 'not_executed'
              : effects.applied + effects.unknown > 0
                ? 'failed_after_effects'
                : 'failed_no_effects'
      return {
        executionId: params.executionId,
        status,
        ...(status === 'completed' ? { output } : {}),
        ...(error ? { error } : {}),
        receipt: {
          ...(disposition ? { disposition } : {}),
          programDigest: sha256(params.program),
          limits: amounts({ ...limit, cost: costLimit }),
          usage: amounts({
            wallTimeMs: status === 'running' ? Date.now() - startedAt : wallTimeMs,
            toolCalls: dispatched,
            outputBytes,
            memoryBytes: memoryPeak,
            cost: spent,
          }),
          effects,
          trace,
          ...(trace === 'none' ? {} : { calls: calls.map((c) => ({ ...c })) }),
        },
      }
    }
    const entry: Entry = { snapshot }
    this.#store.set(key, entry)

    // ---- The sandbox. ----
    const QuickJS = await getQuickJS()
    const runtime = QuickJS.newRuntime()
    // QuickJS reports its own limit as an exception a program can catch, which a budget must not allow.
    // So the hard limit sits above the budget, and the budget is enforced from outside (see the interrupt handler).
    runtime.setMemoryLimit(limit.memoryBytes + (limit.memoryBytes >> 2) + (1 << 20))
    runtime.setMaxStackSize(512 * 1024)
    const vm: QuickJSContext = runtime.newContext()
    const abort = new AbortController()
    const deferreds: QuickJSDeferredPromise[] = []
    const handles: QuickJSHandle[] = []
    const keep = <T extends QuickJSHandle>(h: T): T => (handles.push(h), h)
    let alive = true
    /** Set once: the execution is over whatever the program does next. */
    let ended: { status: Status; error?: ExecutionResult['error'] } | undefined
    const end = (s: Status, e?: ExecutionResult['error']) => void (ended ??= { status: s, error: e })
    const exhausted = (dimension: string) => end('budget_exhausted', { reason: 'budget_exhausted', message: `The ${dimension} budget ran out.`, dimension })

    let wake = () => {}
    const sleep = () =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.max(0, deadline - Date.now()))
        wake = () => (clearTimeout(t), resolve())
      })
    const onAbort = () => (end('cancelled'), wake())
    who.signal?.addEventListener('abort', onAbort, { once: true })
    if (who.signal?.aborted) end('cancelled')

    const sampleMemory = () => {
      const h = runtime.computeMemoryUsage()
      const used = (vm.dump(h) as { memory_used_size?: number }).memory_used_size ?? 0
      h.dispose()
      if (used > memoryPeak) memoryPeak = used
      if (!ended && used > limit.memoryBytes) exhausted('memoryBytes')
    }
    let ticks = 0
    runtime.setInterruptHandler(() => {
      if (!ended && Date.now() > deadline) exhausted('wallTimeMs')
      if (!ended && ++ticks % 8 === 0) sampleMemory()
      return ended !== undefined
    })
    const refuse = (code: string, message: string) => vm.newString(JSON.stringify({ err: { code, message } }))
    const never = () => {
      const d = vm.newPromise()
      deferreds.push(d)
      return d.handle
    }

    const hostCall = (nameH: QuickJSHandle, argsH: QuickJSHandle): QuickJSHandle => {
      if (ended) return never()
      const name = vm.getString(nameH)
      let args: Record<string, unknown>
      try {
        const parsed: unknown = JSON.parse(vm.getString(argsH))
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
        args = parsed as Record<string, unknown>
      } catch {
        return refuse('protocol_error', 'Tool arguments must be a JSON object.')
      }
      const record: CallRecord = { seq: calls.length + 1, tool: name, outcome: 'denied' }
      if (trace !== 'none') record.argumentsDigest = sha256(canonicalJson(args))
      if (trace === 'full') record.arguments = args
      const tool = tools.get(name)
      const constraint = params.grant.tools[name]
      const deny = (code: string, message: string) => {
        if (tool && tool.effect !== 'read') record.applied = 'no'
        calls.push(record)
        return refuse(code, message)
      }
      if (!tool || !constraint) return deny('permission_denied', `The grant does not name "${name}".`)
      record.effect = tool.effect
      const used = perTool.get(name) ?? 0
      if (constraint.maxCalls !== undefined && used >= constraint.maxCalls)
        return deny('permission_denied', `"${name}" may be called ${constraint.maxCalls} time(s) in this execution.`)
      if (tool.requiresApproval && !constraint.approved) return deny('approval_required', `"${name}" needs approval the grant does not carry.`)

      // Checked before dispatch, so never overshot.
      if (dispatched + 1 > limit.toolCalls) return exhausted('toolCalls'), never()
      const price = tool.price ? micros(tool.price) : 0n
      if (costDim && spent + price > costLimit) return exhausted('cost'), never()

      dispatched++
      spent += price
      perTool.set(name, used + 1)
      record.outcome = 'unknown'
      if (tool.effect !== 'read') record.applied = 'unknown'
      if (costDim && tool.price) record.cost = money(price)
      calls.push(record)
      lastDispatched = record.seq
      inflight.add(record.seq)
      sampleMemory()

      const d = vm.newPromise()
      deferreds.push(d)
      const t0 = Date.now()
      const settle = (outcome: Outcome, payload: unknown) => {
        // After the end the server no longer observes outcomes: the record stays unknown.
        if (ended || !alive) return
        inflight.delete(record.seq)
        const json = JSON.stringify(payload)
        record.outcome = outcome
        record.durationMs = Date.now() - t0
        if (outcome !== 'protocol_error') record.resultBytes = Buffer.byteLength(json, 'utf8')
        if (tool.effect !== 'read') record.applied = outcome === 'ok' ? 'yes' : tool.atomic ? 'no' : 'unknown'
        const s = vm.newString(json)
        d.resolve(s)
        s.dispose()
        wake()
      }
      Promise.resolve()
        .then(() => tool.call(args, abort.signal))
        .then(
          (r) => settle(r.isError ? 'tool_error' : 'ok', { ok: { content: r.content ?? [], structuredContent: r.structuredContent, isError: r.isError === true } }),
          (e: unknown) => settle('protocol_error', { err: { code: 'protocol_error', message: e instanceof Error ? e.message : String(e) } }),
        )
      return d.handle
    }

    try {
      keep(vm.newFunction('__host', hostCall)).consume((f) => vm.setProp(vm.global, '__host', f))
      keep(
        vm.newFunction('__remaining', () =>
          vm.newString(
            JSON.stringify({
              wallTimeMs: Math.max(0, deadline - Date.now()),
              toolCalls: limit.toolCalls - dispatched,
              outputBytes: limit.outputBytes,
              ...(costDim ? { cost: money(costLimit - spent) } : {}),
            }),
          ),
        ),
      ).consume((f) => vm.setProp(vm.global, '__remaining', f))
      vm.unwrapResult(vm.evalCode(BOOTSTRAP, 'bootstrap.js')).dispose()

      const describe = (h: QuickJSHandle): string => {
        const v = vm.dump(h) as { name?: string; message?: string } | string
        h.dispose()
        return typeof v === 'object' && v ? `${v.name ?? 'Error'}: ${v.message ?? ''}` : String(v)
      }
      const fail = (reason: string, message: string) =>
        /out of memory/i.test(message) ? exhausted('memoryBytes') : end('failed', { reason, message })

      let pending: QuickJSHandle | undefined
      const compiled = ended ? undefined : vm.evalCode(params.program, 'program.mjs', { type: 'module' })
      if (compiled?.error) fail('compile_error', describe(compiled.error))
      else if (compiled) {
        const ns = keep(compiled.value)
        const main = keep(vm.getProp(ns, 'default'))
        if (vm.typeof(main) !== 'function') fail('compile_error', 'The program must default-export a function.')
        else {
          const run = keep(vm.getProp(vm.global, '__run'))
          const input = keep(params.input === undefined ? vm.undefined : vm.newString(JSON.stringify(params.input)))
          const started = vm.callFunction(run, vm.undefined, main, input)
          if (started.error) fail('program_error', describe(started.error))
          else pending = keep(started.value)
        }
      }

      while (pending && !ended) {
        const jobs = runtime.executePendingJobs()
        if (jobs.error) {
          const message = describe(jobs.error)
          if (!ended) fail('program_error', message)
          break
        }
        if (ended) break
        const state = vm.getPromiseState(pending)
        if (state.type === 'fulfilled') {
          const text = vm.getString(state.value)
          state.value.dispose()
          const done = JSON.parse(text) as { ok?: unknown; err?: { message: string; code?: string } }
          // The interpreter polls for interruption every few thousand jumps, so a loop of slow native
          // calls can return long after the deadline. Finishing late is still running out of time.
          if (Date.now() > deadline) exhausted('wallTimeMs')
          else if (done.err) {
            const code = done.err.code
            fail(code === 'permission_denied' || code === 'approval_required' ? code : 'program_error', done.err.message)
          } else {
            // Calls the program started and did not await still have outcomes to record.
            while (inflight.size && !ended) {
              await sleep()
              if (!ended && Date.now() >= deadline) exhausted('wallTimeMs')
            }
            if (ended) break
            const bytes = Buffer.byteLength(JSON.stringify(done.ok), 'utf8')
            if (bytes > limit.outputBytes) exhausted('outputBytes')
            else {
              outputBytes = bytes
              output = done.ok
              end('completed')
            }
          }
          break
        }
        if (state.type === 'rejected') {
          fail('program_error', describe(state.error))
          break
        }
        await sleep()
        if (!ended && Date.now() >= deadline) exhausted('wallTimeMs')
      }
      if (!ended) end('failed', { reason: 'internal', message: 'The execution ended without a result.' })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (/out of memory/i.test(message)) exhausted('memoryBytes')
      else end('failed', { reason: 'internal', message })
    } finally {
      who.signal?.removeEventListener('abort', onAbort)
      abort.abort()
      try {
        sampleMemory()
      } catch {}
      alive = false
      for (const d of deferreds) if (d.alive) d.dispose()
      for (const h of handles) if (h.alive) h.dispose()
      try {
        vm.dispose()
        runtime.dispose()
      } catch {
        // A program that left objects behind does not fail the execution it belongs to.
      }
    }

    wallTimeMs = Date.now() - startedAt
    status = ended!.status
    error = ended!.error && lastDispatched !== undefined ? { ...ended!.error, seq: lastDispatched } : ended!.error
    entry.expiresAt = Date.now() + settings.receiptTtlMs
    return snapshot()
  }
}
