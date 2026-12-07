/**
 * Standing grants: executions that an event starts, with nobody there.
 *
 * An event extension (MCP Events, SEP-3415) says how an event reaches a client. It leaves open
 * what may then run: "receipt of an event does not constitute authorization to act". The one
 * moment somebody is there to decide is when the subscription is made. A standing grant is that
 * decision, written down: one program, the tools it may read, the tools it may only prepare, a
 * budget for each run, and a limit on runs and money per window of time. It has a hash over its
 * terms, and a wake-up names that hash.
 *
 * What an event can then do:
 *
 * - Start that program, with the event as its input. The event is data: it cannot change the
 *   program, the grant or the budget.
 * - Read. It cannot write. A standing grant admits no effect class but `read`; every other tool
 *   is prepare-only, so what the program wants to change waits in the receipt, under a hash, for
 *   somebody to commit (`prepared.ts`). An event's content is written by a stranger; this is what
 *   keeps a sentence in it from becoming an action.
 * - Run once. Events are delivered at least once; the same `eventId` again runs nothing and
 *   answers what the first did.
 * - Ask for attention. A program that cannot settle an event returns `attention`, and the answer
 *   to the wake-up carries it. Most events then cost no model at all, and the ones that do reach
 *   one arrive with what the program already looked up.
 * - Spend within the window. A flood of events stops at the window's limit of runs and of cost,
 *   and each run's own cost limit is cut to what the window has left.
 *
 * Works over any executor, like `prepared.ts`: it calls `run` and keeps count.
 */
import { ExecutionRejected, canonicalJson, decimal, micros, sha256, type ExecutionResult, type Executor, type HostTool, type Money, type RunParams, type TraceLevel } from './engine.ts'

export interface StandingParams {
  standingId: string
  runtime: string
  program: string
  grant: RunParams['grant']
  /** The budget of each run. */
  budget?: Record<string, unknown>
  /** At most `runs` runs, and `cost` spent, in any `ms` milliseconds. */
  window: { ms: number; runs: number; cost?: Money }
  /** After this moment an event starts nothing. ISO 8601. */
  validUntil?: string
  trace?: TraceLevel
}

/** What was agreed to. Only strings, hashed as a prepared call's terms are. */
export interface StandingTerms {
  standingId: string
  programDigest: string
  grantHash: string
  budgetHash: string
  windowMs: string
  maxRuns: string
  amount?: string
  currency?: string
  validUntil?: string
}

export interface Standing {
  standingId: string
  terms: StandingTerms
  hashAlg: 'sha-256-jcs'
  hash: string
  revoked: boolean
}

export interface StandingEvent {
  /** The event's identifier at its source: what a repeat delivery repeats. */
  eventId: string
  name?: string
  data?: unknown
}

export interface Woken {
  standingId: string
  hash: string
  eventId: string
  executionId: string
  /** True when this event had already started a run: nothing ran for this request. */
  replayed: boolean
  /**
   * Set when the program finished and returned an object with an `attention` member: the program
   * could not settle this event by itself, and says so. Whoever called `wake` decides what to wake
   * for it (a model, a person). The program writes it, so it is no more trusted than the event.
   */
  attention?: unknown
  execution: ExecutionResult
}

interface Run {
  eventId: string
  startedAt: number
  /** Counted against the window: the run's cost limit while it runs, what it spent afterwards. */
  cost: bigint
  result: Promise<Woken>
}

interface Kept {
  params: StandingParams
  standing: Standing
  validUntil?: number
  runs: Map<string, Run>
}

const ZERO = BigInt(0)
const HEX = 'sha256:'.length

export class StandingGrants {
  private readonly kept = new Map<string, Kept>()

  constructor(
    private readonly executor: Executor,
    /** The tool a caller may call directly, or undefined: the same authorization as `tools/call`. */
    private readonly resolveTool: (name: string, caller: string) => HostTool | undefined,
    private readonly options: { now?: () => number; /** How long an event is remembered, so that a repeat of it runs nothing. */ rememberMs?: number } = {},
  ) {}

  private now = () => (this.options.now ?? Date.now)()
  private key = (caller: string, standingId: string) => caller + '\u0000' + standingId

  private costDimension(): { max: string; currency: string } | undefined {
    return (this.executor.capability().dimensions as { cost?: { max: string; currency: string } } | undefined)?.cost
  }

  /** The check a standing grant passes once, before any event: nothing in it may apply an effect. */
  private admit(params: StandingParams, caller: string): void {
    const effects = (params.grant.effects ?? ['read']).filter((e) => e !== 'read')
    if (effects.length) throw new ExecutionRejected('unattended_effect', `A standing grant admits reads only; not ${effects.join(', ')}. Name the tool with "prepare": true.`, { effects })
    const unknown: string[] = []
    const writes: string[] = []
    for (const [name, entry] of Object.entries(params.grant.tools)) {
      const tool = this.resolveTool(name, caller)
      if (!tool) unknown.push(name)
      else if (entry.approved || (tool.effect !== 'read' && !entry.prepare)) writes.push(name)
    }
    if (unknown.length) throw new ExecutionRejected('unknown_tool', `Unknown tools: ${unknown.join(', ')}.`, { tools: unknown })
    if (writes.length) throw new ExecutionRejected('unattended_effect', `With nobody there, these may only be prepared: ${writes.join(', ')}.`, { tools: writes })

    const { ms, runs, cost } = params.window
    if (!Number.isInteger(ms) || ms <= 0 || !Number.isInteger(runs) || runs <= 0) throw new ExecutionRejected('invalid_window', 'window.ms and window.runs are positive whole numbers.')
    if (cost !== undefined) {
      const dim = this.costDimension()
      if (!dim || dim.currency !== cost.currency) throw new ExecutionRejected('unsupported_dimension', dim ? `Cost is metered in ${dim.currency}.` : 'Cost is not metered here.', { dimensions: ['cost'] })
      micros(cost.amount)
    }
    if (params.validUntil !== undefined && Number.isNaN(Date.parse(params.validUntil))) throw new ExecutionRejected('invalid_window', 'validUntil is an ISO 8601 moment.')
  }

  /** Records the decision. The same grant again answers the same; another under the same id is refused. */
  grant(params: StandingParams, who: { caller: string }): Standing {
    this.admit(params, who.caller)
    const terms: StandingTerms = {
      standingId: params.standingId,
      programDigest: sha256(params.program),
      grantHash: sha256(canonicalJson(params.grant)),
      budgetHash: sha256(canonicalJson(params.budget ?? {})),
      windowMs: String(params.window.ms),
      maxRuns: String(params.window.runs),
      ...(params.window.cost ? { amount: params.window.cost.amount, currency: params.window.cost.currency } : {}),
      ...(params.validUntil ? { validUntil: params.validUntil } : {}),
    }
    const hash = sha256(canonicalJson(terms)).slice(HEX)
    const key = this.key(who.caller, params.standingId)
    const earlier = this.kept.get(key)
    if (earlier) {
      if (earlier.standing.hash !== hash) throw new ExecutionRejected('duplicate_standing', `Standing grant "${params.standingId}" exists with other terms. Revoke it, or use another id.`, { hash: earlier.standing.hash })
      return { ...earlier.standing }
    }
    const standing: Standing = { standingId: params.standingId, terms, hashAlg: 'sha-256-jcs', hash, revoked: false }
    this.kept.set(key, { params, standing, ...(params.validUntil ? { validUntil: Date.parse(params.validUntil) } : {}), runs: new Map() })
    return { ...standing }
  }

  private find(standingId: string, caller: string): Kept {
    const k = this.kept.get(this.key(caller, standingId))
    if (!k) throw new ExecutionRejected('unknown_standing', `No standing grant "${standingId}".`)
    return k
  }

  get(standingId: string, who: { caller: string }): Standing {
    return { ...this.find(standingId, who.caller).standing }
  }

  /** From now on an event starts nothing. What already ran stays readable, and its prepared calls stay to be decided. */
  revoke(standingId: string, who: { caller: string }): Standing {
    const k = this.find(standingId, who.caller)
    k.standing.revoked = true
    return { ...k.standing }
  }

  /**
   * An event arrived. Starts the standing program once for it, or refuses, or answers what the
   * first delivery of the same event did. Everything that can refuse happens before the first
   * await, so two deliveries that arrive together start one run.
   */
  async wake(params: { standingId: string; hash: string; event: StandingEvent }, who: { caller: string; signal?: AbortSignal }): Promise<Woken> {
    const k = this.find(params.standingId, who.caller)
    const { standing } = k
    if (standing.hash !== params.hash) throw new ExecutionRejected('hash_mismatch', `The hash does not name standing grant "${standing.standingId}".`, { hash: standing.hash })
    const eventId = params.event?.eventId
    if (typeof eventId !== 'string' || !eventId || eventId.length > 256) throw new ExecutionRejected('invalid_event', 'event.eventId is a string of 1 to 256 characters.')

    const now = this.now()
    const remember = Math.max(this.options.rememberMs ?? 24 * 3600_000, k.params.window.ms)
    k.runs.forEach((r, id) => {
      if (r.startedAt + remember <= now) k.runs.delete(id)
    })
    // A repeat is answered before anything else: what happened is not undone by a later revocation.
    const earlier = k.runs.get(eventId)
    if (earlier) return earlier.result.then((w) => ({ ...w, replayed: true }))

    if (standing.revoked) throw new ExecutionRejected('standing_revoked', `Standing grant "${standing.standingId}" was revoked.`)
    if (k.validUntil !== undefined && k.validUntil <= now) throw new ExecutionRejected('standing_expired', `Standing grant "${standing.standingId}" was valid until ${k.params.validUntil}.`)

    const { window } = k.params
    const inWindow = [...k.runs.values()].filter((r) => r.startedAt + window.ms > now)
    const retryAfterMs = () => Math.min(...inWindow.map((r) => r.startedAt)) + window.ms - now
    if (inWindow.length >= window.runs) throw new ExecutionRejected('window_exhausted', `${window.runs} run(s) per ${window.ms} ms: no more until one leaves the window.`, { dimension: 'runs', retryAfterMs: retryAfterMs() })

    // Each run's cost limit is cut to what the window has left, so the window cannot be overspent.
    let budget = k.params.budget
    let reserved = ZERO
    if (window.cost) {
      const left = micros(window.cost.amount) - inWindow.reduce((sum, r) => sum + r.cost, ZERO)
      if (left <= ZERO) throw new ExecutionRejected('window_exhausted', `${window.cost.amount} ${window.cost.currency} per ${window.ms} ms is spent.`, { dimension: 'cost', retryAfterMs: retryAfterMs() })
      const asked = (budget?.cost as Money | undefined)?.amount ?? this.costDimension()!.max
      reserved = micros(asked) < left ? micros(asked) : left
      budget = { ...budget, cost: { amount: decimal(reserved), currency: window.cost.currency } }
    }

    // One execution per event, under an id anybody holding the grant and the event can work out.
    const executionId = 'wake-' + sha256(standing.hash + '\u0000' + eventId).slice(HEX, HEX + 40)
    const run: Run = { eventId, startedAt: now, cost: reserved, result: undefined as never }
    run.result = this.executor
      .run(
        {
          executionId,
          runtime: k.params.runtime,
          program: k.params.program,
          input: { event: { eventId, ...(params.event.name !== undefined ? { name: params.event.name } : {}), data: params.event.data } },
          grant: k.params.grant,
          ...(budget ? { budget } : {}),
          ...(k.params.trace ? { trace: k.params.trace } : {}),
        },
        who,
      )
      .then(
        (execution): Woken => {
          if (window.cost) run.cost = micros(execution.receipt.usage.cost?.amount ?? '0')
          const out = execution.status === 'completed' && execution.output !== null && typeof execution.output === 'object' ? (execution.output as { attention?: unknown }).attention : undefined
          return { standingId: standing.standingId, hash: standing.hash, eventId, executionId, replayed: false, ...(out !== undefined && out !== null ? { attention: out } : {}), execution }
        },
        (e: unknown) => {
          // Refused before it ran: the event started nothing and may be delivered again.
          k.runs.delete(eventId)
          throw e
        },
      )
    k.runs.set(eventId, run)
    return run.result
  }

  /**
   * What the runs of this grant prepared and nobody has decided yet to read: one entry per run that
   * prepared something and is still kept by the executor. Committed with `execution/commit`.
   */
  async prepared(standingId: string, who: { caller: string }): Promise<{ eventId: string; executionId: string; preparedHash: string; prepared: NonNullable<ExecutionResult['receipt']['prepared']> }[]> {
    const k = this.find(standingId, who.caller)
    const out = []
    for (const run of k.runs.values()) {
      const woken = await run.result.catch(() => undefined)
      if (!woken || woken.execution.status !== 'completed') continue
      let receipt: ExecutionResult['receipt']
      try {
        receipt = this.executor.get(woken.executionId, who.caller).receipt
      } catch {
        continue // no longer kept: its prepared calls can no longer be committed
      }
      if (receipt.prepared?.length && receipt.preparedHash) out.push({ eventId: run.eventId, executionId: woken.executionId, preparedHash: receipt.preparedHash, prepared: receipt.prepared })
    }
    return out
  }
}
