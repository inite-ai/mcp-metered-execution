/**
 * Committing prepared calls: the second half of `tools.prepare`.
 *
 * A program that may not write prepares its writes instead. A tool that can be simulated is run
 * without its effect when the call is prepared (the soft run), so the program sees what the call
 * would return, and a call that would fail is never recorded. Each prepared call is in the receipt,
 * whole, under a hash that also covers the state it was simulated on. Whoever holds the receipt
 * (a host showing it to a person, a policy) decides, and commits by hash: one call, or the list.
 *
 * A commit is refused as `stale` when the state a call was simulated on has changed since. The
 * list is checked whole before any of it is applied, and then applied in order, stopping at the
 * first call that does not succeed. A prepared call is made at most once: a repeat runs nothing
 * and answers what the first did, so a caller that lost the answer can ask again.
 *
 * Works over any executor: it reads the stored receipt and calls the tool the caller could call
 * directly. Nothing here knows about the sandbox.
 */
import { ExecutionRejected, type Applied, type Executor, type HostTool, type Outcome, type PreparedCall, type ToolResult } from './engine.ts'

export interface Committed {
  executionId: string
  prepared: string
  hash: string
  tool: string
  outcome: Outcome
  applied: Applied
  /** True when this answer repeats an earlier commit: nothing ran for this request. */
  replayed: boolean
  committedAt: string
  result?: ToolResult
}

export interface CommittedList {
  executionId: string
  hash: string
  /** One entry per call that was made or had been made before, in order. */
  committed: Committed[]
  /** Prepared calls after the one that did not succeed: not made. */
  notCommitted: string[]
}

type Kept = Omit<Committed, 'replayed'>
interface Who {
  caller: string
  signal?: AbortSignal
}

export class PreparedCalls {
  private readonly done = new Map<string, Promise<Kept>>()

  constructor(
    private readonly executor: Executor,
    /** The tool a caller may call directly, or undefined: the same authorization as `tools/call`. */
    private readonly resolveTool: (name: string, caller: string) => HostTool | undefined,
  ) {}

  private list(executionId: string, caller: string): { prepared: PreparedCall[]; listHash?: string } {
    const execution = this.executor.get(executionId, caller)
    // A program that failed or ran out of budget did not finish deciding what to ask for.
    if (execution.status !== 'completed') throw new ExecutionRejected('execution_not_completed', `Execution "${executionId}" is ${execution.status}: its prepared calls cannot be committed.`)
    return { prepared: execution.receipt.prepared ?? [], listHash: execution.receipt.preparedHash }
  }

  private toolOf(call: PreparedCall, caller: string): HostTool {
    const tool = this.resolveTool(call.tool, caller)
    if (!tool) throw new ExecutionRejected('unknown_tool', `Unknown tool: ${call.tool}.`, { tools: [call.tool] })
    return tool
  }

  private key = (caller: string, executionId: string, id: string) => [caller, executionId, id].join('\u0000')

  /** The reason this call can no longer be committed as it was prepared, or undefined. */
  private async stale(call: PreparedCall, tool: HostTool, signal: AbortSignal): Promise<string | undefined> {
    if (!tool.simulate || call.terms.basis === undefined) return undefined
    const now = await tool.simulate(call.arguments, signal, new Map())
    if (now.basis !== call.terms.basis) return 'the state it was prepared on has changed'
    return now.result.isError ? 'it would now fail' : undefined
  }

  /** Makes the call. Claimed before the tool is called, so that two commits sent together make one call. */
  private make(executionId: string, call: PreparedCall, tool: HostTool, who: Who): Promise<Kept> {
    const running = (async (): Promise<Kept> => {
      const base = { executionId, prepared: call.id, hash: call.hash, tool: call.tool, committedAt: new Date().toISOString() }
      try {
        const result = await tool.call(call.arguments, who.signal ?? new AbortController().signal)
        const ok = result.isError !== true
        return { ...base, outcome: ok ? 'ok' : 'tool_error', applied: ok ? 'yes' : tool.atomic ? 'no' : 'unknown', result }
      } catch (e) {
        return { ...base, outcome: 'protocol_error', applied: 'unknown', result: { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] } }
      }
    })()
    this.done.set(this.key(who.caller, executionId, call.id), running)
    return running
  }

  /** One prepared call, named by its own hash. */
  async commit(params: { executionId: string; prepared: string; hash: string }, who: Who): Promise<Committed> {
    const call = this.list(params.executionId, who.caller).prepared.find((p) => p.id === params.prepared)
    if (!call) throw new ExecutionRejected('unknown_prepared_call', `Execution "${params.executionId}" prepared no call "${params.prepared}".`)
    if (call.hash !== params.hash) throw new ExecutionRejected('hash_mismatch', `The hash does not name prepared call "${call.id}".`, { hash: call.hash })
    const earlier = this.done.get(this.key(who.caller, params.executionId, call.id))
    if (earlier) return { ...(await earlier), replayed: true }

    const tool = this.toolOf(call, who.caller)
    const why = await this.stale(call, tool, who.signal ?? new AbortController().signal)
    if (why) throw new ExecutionRejected('stale', `Prepared call "${call.id}" was not made: ${why}.`, { prepared: [call.id] })
    // Another commit of the same call may have claimed it while this one was checking.
    const claimed = this.done.get(this.key(who.caller, params.executionId, call.id))
    if (claimed) return { ...(await claimed), replayed: true }
    return { ...(await this.make(params.executionId, call, tool, who)), replayed: false }
  }

  /** The whole list, named by `receipt.preparedHash`: checked whole, then made in order. */
  async commitAll(params: { executionId: string; hash: string }, who: Who): Promise<CommittedList> {
    const { prepared, listHash } = this.list(params.executionId, who.caller)
    if (!prepared.length) throw new ExecutionRejected('unknown_prepared_call', `Execution "${params.executionId}" prepared no calls.`)
    if (listHash !== params.hash) throw new ExecutionRejected('hash_mismatch', 'The hash does not name the list of prepared calls.', { hash: listHash })
    const signal = who.signal ?? new AbortController().signal
    const has = (p: PreparedCall) => this.done.get(this.key(who.caller, params.executionId, p.id))

    // Nothing is applied unless every call that is still to be made can be made as it was prepared.
    const tools = prepared.map((p) => this.toolOf(p, who.caller))
    const staleIds: string[] = []
    for (const [i, p] of prepared.entries()) if (!has(p) && (await this.stale(p, tools[i]!, signal))) staleIds.push(p.id)
    if (staleIds.length) throw new ExecutionRejected('stale', `Nothing was committed: ${staleIds.length} prepared call(s) can no longer be made as prepared.`, { prepared: staleIds })

    const committed: Committed[] = []
    for (const [i, p] of prepared.entries()) {
      const earlier = has(p)
      const c: Committed = earlier ? { ...(await earlier), replayed: true } : { ...(await this.make(params.executionId, p, tools[i]!, who)), replayed: false }
      committed.push(c)
      if (c.outcome !== 'ok') return { executionId: params.executionId, hash: params.hash, committed, notCommitted: prepared.slice(i + 1).map((x) => x.id) }
    }
    return { executionId: params.executionId, hash: params.hash, committed, notCommitted: [] }
  }
}
