/**
 * One execution: the sandbox, the calls it lets through, the budget it holds
 * them to, and the receipt of what happened. `engine.ts` decides whether an
 * execution may start and keeps it afterwards.
 *
 * Written without private `#` fields, bigint literals or for-of over a Map,
 * so that a host compiling to an older target can take the file as it is.
 */
import type { QuickJSContext, QuickJSDeferredPromise, QuickJSHandle, QuickJSRuntime, QuickJSWASMModule } from 'quickjs-emscripten'
import {
  canonicalJson,
  listHash,
  decimal,
  micros,
  own,
  sha256,
  type Admitted,
  type Amounts,
  type Applied,
  type CallRecord,
  type Disposition,
  type ExecutionResult,
  type ExecutorSettings,
  type Money,
  type Outcome,
  type PreparedCall,
  type Simulated,
  type RunParams,
  type Status,
} from './model.ts'

/** Runs inside the sandbox. `__host` answers a string when it refuses, a promise when it dispatched. */
const BOOTSTRAP = `
globalThis.__run = async (main, inputJson) => {
  const host = __host, remaining = __remaining, prepareHost = __prepare
  const tools = Object.freeze({
    call: async (name, args) => {
      const r = host(String(name), JSON.stringify(args === undefined ? {} : args))
      const o = JSON.parse(typeof r === 'string' ? r : await r)
      if (o.err) { const e = new Error(o.err.message); e.code = o.err.code; throw e }
      return o.ok
    },
    prepare: async (name, args) => {
      const r = prepareHost(String(name), JSON.stringify(args === undefined ? {} : args))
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
    // quiet: what the program threw is its answer, carried out of the sandbox as data
    return JSON.stringify({ err: { message: e instanceof Error ? e.name + ': ' + e.message : String(e), code: e && e.code } })
  }
}
`

type Failure = ExecutionResult['error']
const textOf = (r: { content?: unknown[] }) => ((r.content ?? []) as { text?: string }[]).map((c) => c.text ?? '').join(' ').trim()
const ZERO = BigInt(0)

export class Execution {
  private readonly calls: CallRecord[] = []
  private readonly prepared: PreparedCall[] = []
  private readonly scratch = new Map<string, unknown>()
  private readonly perTool = new Map<string, number>()
  private readonly inflight = new Set<number>()
  private dispatched = 0
  private spent = ZERO
  private outputBytes = 0
  private memoryPeak = 0
  private wallTimeMs = 0
  private status: Status = 'running'
  private output: unknown
  private error: Failure
  private lastDispatched: number | undefined
  private readonly startedAt = Date.now()
  private readonly deadline: number
  /** Set once: the execution is over whatever the program does next. */
  private ended: { status: Status; error?: Failure } | undefined

  private runtime: QuickJSRuntime | undefined
  private vm!: QuickJSContext
  private alive = true
  private ticks = 0
  /** Polls of the interpreter's interrupt counter the program has been let through. */
  private steps = 0
  private wake = () => {}
  private readonly abort = new AbortController()
  private readonly deferreds: QuickJSDeferredPromise[] = []
  private readonly handles: QuickJSHandle[] = []

  constructor(
    private readonly params: RunParams,
    private readonly admitted: Admitted,
    private readonly settings: ExecutorSettings,
  ) {
    this.deadline = this.startedAt + admitted.limit.wallTimeMs
  }

  private money(u: bigint): Money {
    return { amount: decimal(u), currency: this.settings.dimensions.cost!.currency }
  }

  /** What the tool calls and the steps so far come to. */
  private cost(): bigint {
    return this.spent + BigInt(this.steps) * this.admitted.stepPrice
  }

  private amounts(v: { wallTimeMs: number; toolCalls: number; outputBytes: number; memoryBytes: number; computeUnits?: number; cost: bigint }): Amounts {
    return {
      wallTimeMs: v.wallTimeMs,
      toolCalls: v.toolCalls,
      outputBytes: v.outputBytes,
      memoryBytes: v.memoryBytes,
      ...(v.computeUnits !== undefined ? { computeUnits: v.computeUnits } : {}),
      ...(this.settings.dimensions.cost ? { cost: this.money(v.cost) } : {}),
    }
  }

  /** The execution as it stands now: running, or finished with its receipt. */
  snapshot(): ExecutionResult {
    const { status, calls } = this
    const { limit, costLimit, trace } = this.admitted
    const effectful = calls.filter((c) => c.outcome !== 'denied' && c.effect !== 'read')
    const count = (a: Applied) => effectful.filter((c) => c.applied === a).length
    const effects = { applied: count('yes'), unknown: count('unknown'), notApplied: count('no') }
    const disposition: Disposition | undefined =
      status === 'running'
        ? undefined
        : status === 'completed'
          ? 'completed'
          : this.dispatched === 0
            ? 'not_executed'
            : effects.applied + effects.unknown > 0
              ? 'failed_after_effects'
              : 'failed_no_effects'
    return {
      executionId: this.params.executionId,
      status,
      ...(status === 'completed' ? { output: this.output } : {}),
      ...(this.error ? { error: this.error } : {}),
      receipt: {
        ...(disposition ? { disposition } : {}),
        programDigest: sha256(this.params.program),
        limits: this.amounts({ ...limit, ...(this.admitted.stepLimit !== undefined ? { computeUnits: this.admitted.stepLimit } : {}), cost: costLimit }),
        usage: this.amounts({
          wallTimeMs: status === 'running' ? Date.now() - this.startedAt : this.wallTimeMs,
          toolCalls: this.dispatched,
          outputBytes: this.outputBytes,
          memoryBytes: this.memoryPeak,
          ...(this.admitted.stepLimit !== undefined ? { computeUnits: this.steps } : {}),
          cost: this.cost(),
        }),
        effects,
        trace,
        ...(trace === 'none' ? {} : { calls: calls.map((c) => ({ ...c })) }),
        ...(this.prepared.length ? { prepared: this.prepared.map((p) => ({ ...p })), preparedHash: listHash(this.prepared) } : {}),
      },
    }
  }

  /** Asked through a method, so that a check after a call that may have ended the execution is not taken for decided. */
  private over(): boolean {
    return this.ended !== undefined
  }

  private end(status: Status, error?: Failure): void {
    if (this.ended === undefined) this.ended = { status, error }
  }

  private exhausted(dimension: string): void {
    this.end('budget_exhausted', { reason: 'budget_exhausted', message: `The ${dimension} budget ran out.`, dimension })
  }

  private fail(reason: string, message: string): void {
    if (/out of memory/i.test(message)) this.exhausted('memoryBytes')
    else this.end('failed', { reason, message })
  }

  private sleep(): Promise<void> {
    return new Promise<void>((resolve) => {
      const t = setTimeout(resolve, Math.max(0, this.deadline - Date.now()))
      this.wake = () => (clearTimeout(t), resolve())
    })
  }

  private sampleMemory(): void {
    if (!this.runtime) return
    const h = this.runtime.computeMemoryUsage()
    const used = (this.vm.dump(h) as { memory_used_size?: number }).memory_used_size ?? 0
    h.dispose()
    if (used > this.memoryPeak) this.memoryPeak = used
    if (!this.over() && used > this.admitted.limit.memoryBytes) this.exhausted('memoryBytes')
  }

  private keep<T extends QuickJSHandle>(h: T): T {
    this.handles.push(h)
    return h
  }

  /** A promise the program waits on for ever: the execution is over, and nothing more is told to it. */
  private never(): QuickJSHandle {
    const d = this.vm.newPromise()
    this.deferreds.push(d)
    return d.handle
  }

  private describe(h: QuickJSHandle): string {
    const v = this.vm.dump(h) as { name?: string; message?: string } | string | null
    h.dispose()
    return typeof v === 'object' && v ? `${v.name ?? 'Error'}: ${v.message ?? ''}` : String(v)
  }

  /** The sandbox, with the two functions the program's side of it calls. */
  private open(quickjs: QuickJSWASMModule): void {
    const { limit, costLimit } = this.admitted
    const runtime = (this.runtime = quickjs.newRuntime())
    // QuickJS reports its own limit as an exception a program can catch, which a budget must not allow.
    // So the hard limit sits above the budget, and the budget is enforced from outside (see the interrupt handler).
    runtime.setMemoryLimit(limit.memoryBytes + (limit.memoryBytes >> 2) + (1 << 20))
    runtime.setMaxStackSize(512 * 1024)
    const vm = (this.vm = runtime.newContext())
    const { stepLimit, stepPrice } = this.admitted
    runtime.setInterruptHandler(() => {
      // The step is refused before it is counted, so the receipt never says more than the limit.
      // Steps come first and the clock second: where both would stop the program, the one that
      // is the same on every machine is the one named.
      if (!this.over() && stepLimit !== undefined) {
        if (this.steps + 1 > stepLimit) this.exhausted('computeUnits')
        else if (stepPrice > ZERO && this.cost() + stepPrice > costLimit) this.exhausted('cost')
        else this.steps++
      }
      if (!this.over() && Date.now() > this.deadline) this.exhausted('wallTimeMs')
      if (!this.over() && ++this.ticks % 8 === 0) this.sampleMemory()
      return this.over()
    })
    this.keep(vm.newFunction('__host', (nameH: QuickJSHandle, argsH: QuickJSHandle) => this.hostCall(nameH, argsH))).consume((f) => vm.setProp(vm.global, '__host', f))
    this.keep(vm.newFunction('__prepare', (nameH: QuickJSHandle, argsH: QuickJSHandle) => this.hostPrepare(nameH, argsH))).consume((f) => vm.setProp(vm.global, '__prepare', f))
    this.keep(
      vm.newFunction('__remaining', () =>
        vm.newString(
          JSON.stringify({
            wallTimeMs: Math.max(0, this.deadline - Date.now()),
            toolCalls: limit.toolCalls - this.dispatched,
            outputBytes: limit.outputBytes,
            ...(stepLimit !== undefined ? { computeUnits: stepLimit - this.steps } : {}),
            ...(this.settings.dimensions.cost ? { cost: this.money(costLimit - this.cost()) } : {}),
          }),
        ),
      ),
    ).consume((f) => vm.setProp(vm.global, '__remaining', f))
    vm.unwrapResult(vm.evalCode(BOOTSTRAP, 'bootstrap.js')).dispose()
  }

  /**
   * `tools.prepare` from the program: nothing is dispatched. The exact call is written into the
   * receipt under a hash, and the program gets its id back to return in its output.
   */
  private hostPrepare(nameH: QuickJSHandle, argsH: QuickJSHandle): QuickJSHandle {
    const { vm } = this
    const refuse = (code: string, message: string) => vm.newString(JSON.stringify({ err: { code, message } }))
    if (this.over()) return refuse('ended', 'The execution has ended.')
    const name = vm.getString(nameH)
    let args: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(vm.getString(argsH))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
      args = parsed as Record<string, unknown>
    } catch {
      // quiet: the program's own bad arguments, answered to the program
      return refuse('protocol_error', 'Tool arguments must be a JSON object.')
    }
    const tool = this.admitted.tools.get(name)
    const constraint = own(this.params.grant.tools, name)
    if (!tool || !constraint) return refuse('permission_denied', `The grant does not name "${name}".`)
    const used = this.perTool.get(name) ?? 0
    if (constraint.maxCalls !== undefined && used >= constraint.maxCalls) return refuse('permission_denied', `"${name}" may be called or prepared ${constraint.maxCalls} time(s) in this execution.`)
    // A receipt is bounded by the budget: no more prepared calls than calls it allows.
    if (this.prepared.length >= this.admitted.limit.toolCalls) return refuse('permission_denied', `No more than ${this.admitted.limit.toolCalls} calls may be prepared in this execution.`)
    this.perTool.set(name, used + 1)
    const costDim = this.settings.dimensions.cost
    const record = (sim?: Simulated): string => {
      const terms: PreparedCall['terms'] = {
        tool: name,
        argumentsHash: sha256(canonicalJson(args)),
        executionId: this.params.executionId,
        ...(costDim && tool.price ? { amount: tool.price, currency: costDim.currency } : {}),
        ...(sim?.basis !== undefined ? { basis: sim.basis } : {}),
      }
      const call: PreparedCall = {
        id: `p${this.prepared.length + 1}`,
        tool: name,
        effect: tool.effect,
        arguments: args,
        terms,
        ...(sim ? { simulated: sim.result } : {}),
        hashAlg: 'sha-256-jcs',
        hash: sha256(canonicalJson(terms)).slice('sha256:'.length),
      }
      this.prepared.push(call)
      return JSON.stringify({ ok: { prepared: call.id, hash: call.hash, ...(sim ? { result: sim.result } : {}) } })
    }
    if (!tool.simulate) return vm.newString(record())

    // The soft run: the call without its effect. One that would fail is answered to the program and not recorded.
    const d = vm.newPromise()
    this.deferreds.push(d)
    const settle = (json: string) => {
      if (this.over() || !this.alive) return
      const s = vm.newString(json)
      d.resolve(s)
      s.dispose()
      this.wake()
    }
    const refused = (code: string, message: string) => (this.perTool.set(name, (this.perTool.get(name) ?? 1) - 1), settle(JSON.stringify({ err: { code, message } })))
    Promise.resolve()
      .then(() => tool.simulate!(args, this.abort.signal, this.scratch))
      .then(
        (sim) => {
          if (this.over() || !this.alive) return
          if (sim.result.isError) return refused('would_fail', textOf(sim.result) || `"${name}" would fail.`)
          settle(record(sim))
        },
        (e: unknown) => refused('protocol_error', e instanceof Error ? e.message : String(e)),
      )
    return d.handle
  }

  /** `tools.call` from the program: refused with a reason, stopped by the budget, or dispatched and recorded. */
  private hostCall(nameH: QuickJSHandle, argsH: QuickJSHandle): QuickJSHandle {
    const { vm } = this
    const { tools, limit, costLimit, trace } = this.admitted
    const costDim = this.settings.dimensions.cost
    if (this.over()) return this.never()
    const refuse = (code: string, message: string) => vm.newString(JSON.stringify({ err: { code, message } }))
    const name = vm.getString(nameH)
    let args: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(vm.getString(argsH))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error()
      args = parsed as Record<string, unknown>
    } catch {
      // quiet: the program's own bad arguments, answered to the program
      return refuse('protocol_error', 'Tool arguments must be a JSON object.')
    }
    const record: CallRecord = { seq: this.calls.length + 1, tool: name, outcome: 'denied' }
    if (trace !== 'none') record.argumentsDigest = sha256(canonicalJson(args))
    if (trace === 'full') record.arguments = args
    const tool = tools.get(name)
    const constraint = own(this.params.grant.tools, name)
    const deny = (code: string, message: string) => {
      if (tool && tool.effect !== 'read') record.applied = 'no'
      this.calls.push(record)
      return refuse(code, message)
    }
    if (!tool || !constraint) return deny('permission_denied', `The grant does not name "${name}".`)
    record.effect = tool.effect
    const used = this.perTool.get(name) ?? 0
    if (constraint.maxCalls !== undefined && used >= constraint.maxCalls) return deny('permission_denied', `"${name}" may be called ${constraint.maxCalls} time(s) in this execution.`)
    if (this.admitted.prepareOnly.has(name)) return deny('prepare_only', `"${name}" may be prepared in this execution, not called.`)
    if (tool.requiresApproval && !constraint.approved) return deny('approval_required', `"${name}" needs approval the grant does not carry.`)

    // Checked before dispatch, so never overshot.
    if (this.dispatched + 1 > limit.toolCalls) return this.exhausted('toolCalls'), this.never()
    const price = tool.price ? micros(tool.price) : ZERO
    if (costDim && this.cost() + price > costLimit) return this.exhausted('cost'), this.never()

    this.dispatched++
    this.spent += price
    this.perTool.set(name, used + 1)
    record.outcome = 'unknown'
    if (tool.effect !== 'read') record.applied = 'unknown'
    if (costDim && tool.price) record.cost = this.money(price)
    this.calls.push(record)
    this.lastDispatched = record.seq
    this.inflight.add(record.seq)
    this.sampleMemory()

    const d = vm.newPromise()
    this.deferreds.push(d)
    const t0 = Date.now()
    const settle = (outcome: Outcome, payload: unknown) => {
      // After the end the server no longer observes outcomes: the record stays unknown.
      if (this.over() || !this.alive) return
      this.inflight.delete(record.seq)
      const json = JSON.stringify(payload)
      record.outcome = outcome
      record.durationMs = Date.now() - t0
      if (outcome !== 'protocol_error') record.resultBytes = Buffer.byteLength(json, 'utf8')
      if (tool.effect !== 'read') record.applied = outcome === 'ok' ? 'yes' : tool.atomic ? 'no' : 'unknown'
      const s = vm.newString(json)
      d.resolve(s)
      s.dispose()
      this.wake()
    }
    Promise.resolve()
      .then(() => tool.call(args, this.abort.signal))
      .then(
        (r) => settle(r.isError ? 'tool_error' : 'ok', { ok: { content: r.content ?? [], structuredContent: r.structuredContent, isError: r.isError === true } }),
        (e: unknown) => settle('protocol_error', { err: { code: 'protocol_error', message: e instanceof Error ? e.message : String(e) } }),
      )
    return d.handle
  }

  /** Compiles the program and calls its default export. The promise of its answer, unless it failed before that. */
  private start(): QuickJSHandle | undefined {
    const { vm } = this
    if (this.over()) return undefined
    const compiled = vm.evalCode(this.params.program, 'program.mjs', { type: 'module' })
    if (compiled.error) return void this.fail('compile_error', this.describe(compiled.error))
    const ns = this.keep(compiled.value)
    const main = this.keep(vm.getProp(ns, 'default'))
    if (vm.typeof(main) !== 'function') return void this.fail('compile_error', 'The program must default-export a function.')
    const run = this.keep(vm.getProp(vm.global, '__run'))
    const input = this.keep(this.params.input === undefined ? vm.undefined : vm.newString(JSON.stringify(this.params.input)))
    const started = vm.callFunction(run, vm.undefined, main, input)
    if (started.error) return void this.fail('program_error', this.describe(started.error))
    return this.keep(started.value)
  }

  /** The program answered: an error of its own, or an output that is taken if it came in time and fits. */
  private async finish(text: string): Promise<void> {
    const { limit } = this.admitted
    const done = JSON.parse(text) as { ok?: unknown; err?: { message: string; code?: string } }
    // The interpreter polls for interruption every few thousand jumps, so a loop of slow native
    // calls can return long after the deadline. Finishing late is still running out of time.
    if (Date.now() > this.deadline) return this.exhausted('wallTimeMs')
    if (done.err) {
      const code = done.err.code
      return this.fail(code === 'permission_denied' || code === 'approval_required' ? code : 'program_error', done.err.message)
    }
    // Calls the program started and did not await still have outcomes to record.
    while (this.inflight.size && !this.over()) {
      await this.sleep()
      if (!this.over() && Date.now() >= this.deadline) this.exhausted('wallTimeMs')
    }
    if (this.over()) return
    const bytes = Buffer.byteLength(JSON.stringify(done.ok), 'utf8')
    if (bytes > limit.outputBytes) return this.exhausted('outputBytes')
    this.outputBytes = bytes
    this.output = done.ok
    this.end('completed')
  }

  /** Runs the interpreter's jobs between tool results until the program answers or the execution ends. */
  private async drive(pending: QuickJSHandle): Promise<void> {
    const { vm } = this
    while (!this.over()) {
      const jobs = this.runtime!.executePendingJobs()
      if (jobs.error) {
        const message = this.describe(jobs.error)
        if (!this.over()) this.fail('program_error', message)
        return
      }
      if (this.over()) return
      const state = vm.getPromiseState(pending)
      if (state.type === 'fulfilled') {
        const text = vm.getString(state.value)
        state.value.dispose()
        return this.finish(text)
      }
      if (state.type === 'rejected') return this.fail('program_error', this.describe(state.error))
      await this.sleep()
      if (!this.over() && Date.now() >= this.deadline) this.exhausted('wallTimeMs')
    }
  }

  private close(): void {
    this.abort.abort()
    try {
      this.sampleMemory()
    } catch {
      // quiet: a last reading of memory from an interpreter that may already be gone
    }
    this.alive = false
    for (const d of this.deferreds) if (d.alive) d.dispose()
    for (const h of this.handles) if (h.alive) h.dispose()
    try {
      if (this.runtime) this.vm.dispose()
      this.runtime?.dispose()
    } catch {
      // quiet: a program that left objects behind does not fail the execution it belongs to
    }
  }

  /** Runs the program to its end, whichever end that is, and answers the finished execution. */
  async run(load: () => Promise<QuickJSWASMModule>, signal?: AbortSignal): Promise<ExecutionResult> {
    const onAbort = () => (this.end('cancelled'), this.wake())
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) this.end('cancelled')
    try {
      this.open(await load())
      const pending = this.start()
      if (pending) await this.drive(pending)
      if (!this.over()) this.end('failed', { reason: 'internal', message: 'The execution ended without a result.' })
    } catch (e) {
      // quiet: a failure in here is how the execution ended, and its receipt says so
      this.fail('internal', e instanceof Error ? e.message : String(e))
    } finally {
      signal?.removeEventListener('abort', onAbort)
      this.close()
    }
    const ended = this.ended!
    this.wallTimeMs = Date.now() - this.startedAt
    this.status = ended.status
    this.error = ended.error && this.lastDispatched !== undefined ? { ...ended.error, seq: this.lastDispatched } : ended.error
    return this.snapshot()
  }
}
