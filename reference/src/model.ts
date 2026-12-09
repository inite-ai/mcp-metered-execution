/**
 * What metered execution is made of: the words of the receipt, the settings a
 * server publishes, and the two small things everything else counts with.
 *
 * Follows seps/0000-metered-execution.md, revision 0.1.0.
 */
import { createHash } from 'node:crypto'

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
  /** `tx` is the server's open transaction when the call is part of an all-or-nothing commit, and undefined otherwise. */
  call(args: Record<string, unknown>, signal: AbortSignal, tx?: unknown): Promise<ToolResult>
  /**
   * The call without its effect: what it would return, and `basis`, a version of the state that
   * answer rests on. A prepared call of a tool that has this is run through it first, and is not
   * recorded if it would fail; a commit is refused when the basis is no longer the same.
   * `scratch` is one map per execution, for a server that lets a simulated call see the ones before it.
   */
  simulate?(args: Record<string, unknown>, signal: AbortSignal, scratch: Map<string, unknown>, tx?: unknown): Promise<Simulated>
}

export interface Simulated {
  result: ToolResult
  basis?: string
}

export interface Dim {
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
    /**
     * Computation between tool calls, counted by the interpreter and not by a clock: the same
     * program with the same input and the same tool results uses the same number of steps on
     * every machine. `unit` names what one step is, so a receipt can be checked by running the
     * program again in the same interpreter. `price` is what one step costs, in the cost
     * dimension's currency; a server that counts steps and does not sell them leaves it out.
     */
    computeUnits?: Dim & { unit: string; price?: string }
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
    /**
     * `prepare`: the program may prepare calls of this tool and may not make them. Such a tool
     * needs no effect class in the grant, because preparing applies nothing.
     */
    tools: Record<string, { maxCalls?: number; approved?: boolean; prepare?: boolean }>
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

/**
 * A call a program asked for and did not make: the exact tool and arguments, under a hash. Whoever
 * holds the receipt decides; `execution/commit` then makes that call, once.
 *
 * `terms` has the members of a payment's terms in the Financial Services IG's proposal (#22), all
 * strings, and `hash` is SHA-256 over their RFC 8785 form: a call with a price and a call that
 * needs a yes are the same object.
 */
export interface PreparedCall {
  id: string
  tool: string
  effect: Effect
  arguments: Record<string, unknown>
  terms: { tool: string; argumentsHash: string; executionId: string; amount?: string; currency?: string; basis?: string }
  /** What the call returned when it was simulated. Absent for a tool that cannot be simulated. */
  simulated?: ToolResult
  hashAlg: 'sha-256-jcs'
  hash: string
}

export interface Amounts {
  wallTimeMs: number
  toolCalls: number
  outputBytes: number
  memoryBytes: number
  /** Present where the server meters steps. */
  computeUnits?: number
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
  /** Calls the program prepared. Always whole, whatever the trace level: they are what is decided on. */
  prepared?: PreparedCall[]
  /** SHA-256 over the hashes of `prepared`, in order: what a commit of the whole list names. */
  preparedHash?: string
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

/** A record's own entry: a name a program made up is never answered from the prototype. */
export function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined
}

export const sha256 = (s: string) => 'sha256:' + createHash('sha256').update(s, 'utf8').digest('hex')

/** What a commit of a whole list of prepared calls names: SHA-256 over their hashes, in order. */
export const listHash = (prepared: { hash: string }[]) => sha256(prepared.map((p) => p.hash).join('\n')).slice('sha256:'.length)

/** RFC 8785 for the values JSON.parse produces: sorted keys, ECMAScript numbers. */
export function canonicalJson(v: unknown): string {
  if (v === undefined) return 'null'
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']'
  const o = v as Record<string, unknown>
  return (
    '{' +
    Object.keys(o)
      .filter((k) => o[k] !== undefined)
      // Code units, as RFC 8785 orders keys: not the reader's alphabet.
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((k) => JSON.stringify(k) + ':' + canonicalJson(o[k]))
      .join(',') +
    '}'
  )
}

// Money is counted in millionths, as integers: sums of decimals do not drift.
const MICRO = BigInt(1_000_000)
export function micros(amount: string): bigint {
  if (!/^\d+(?:\.\d{1,6})?$/.test(amount)) throw new ExecutionRejected('unsupported_dimension', `"${amount}" is not a decimal amount with at most six places.`)
  const [whole = '0', frac = ''] = amount.split('.')
  return BigInt(whole) * MICRO + BigInt(frac.padEnd(6, '0'))
}
export function decimal(u: bigint): string {
  let frac = (u % MICRO).toString().padStart(6, '0')
  while (frac.endsWith('0')) frac = frac.slice(0, -1)
  return (u / MICRO).toString() + (frac ? '.' + frac : '')
}

export const DIMENSIONS = ['wallTimeMs', 'toolCalls', 'outputBytes', 'memoryBytes', 'computeUnits', 'cost'] as const
/**
 * What one step is in this reference: one poll of QuickJS's interrupt counter, which the
 * interpreter decrements on every call and every backward jump and polls when it reaches zero.
 */
export const STEP_UNIT = 'quickjs-interrupt'
export const NUMERIC = ['wallTimeMs', 'toolCalls', 'outputBytes', 'memoryBytes'] as const

/** What the check before anything runs leaves for the execution: the tools it may call and its limits. */
export interface Admitted {
  tools: Map<string, HostTool>
  /** Tools the program may prepare and may not call. */
  prepareOnly: Set<string>
  limit: Record<(typeof NUMERIC)[number], number>
  /** Undefined where steps are not metered. */
  stepLimit?: number
  /** What one step costs, in millionths of the currency. Zero where steps are not sold. */
  stepPrice: bigint
  costLimit: bigint
  trace: TraceLevel
}
