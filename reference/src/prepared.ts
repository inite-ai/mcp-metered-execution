/**
 * Committing a prepared call: the second half of `tools.prepare`.
 *
 * A program that may not write prepares its writes instead. Each one is in the receipt, whole,
 * under a hash. Whoever holds the receipt (a host showing it to a person, a policy) decides, and
 * commits by naming the execution, the prepared call and its hash. The server then makes exactly
 * that call, once: a second commit of the same prepared call runs nothing and answers what the
 * first one did, so a caller that lost the answer can ask again without applying the effect twice.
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

export class PreparedCalls {
  private readonly done = new Map<string, Promise<Omit<Committed, 'replayed'>>>()

  constructor(
    private readonly executor: Executor,
    /** The tool a caller may call directly, or undefined: the same authorization as `tools/call`. */
    private readonly resolveTool: (name: string, caller: string) => HostTool | undefined,
  ) {}

  /** The prepared call a commit names, or a rejection that says why it cannot be committed. */
  private find(executionId: string, id: string, hash: string, caller: string): PreparedCall {
    const execution = this.executor.get(executionId, caller)
    // A program that failed or ran out of budget did not finish deciding what to ask for.
    if (execution.status !== 'completed') throw new ExecutionRejected('execution_not_completed', `Execution "${executionId}" is ${execution.status}: its prepared calls cannot be committed.`)
    const call = execution.receipt.prepared?.find((p) => p.id === id)
    if (!call) throw new ExecutionRejected('unknown_prepared_call', `Execution "${executionId}" prepared no call "${id}".`)
    if (call.hash !== hash) throw new ExecutionRejected('hash_mismatch', `The hash does not name prepared call "${id}".`, { hash: call.hash })
    return call
  }

  async commit(params: { executionId: string; prepared: string; hash: string }, who: { caller: string; signal?: AbortSignal }): Promise<Committed> {
    const call = this.find(params.executionId, params.prepared, params.hash, who.caller)
    const key = [who.caller, params.executionId, call.id].join('\u0000')
    const earlier = this.done.get(key)
    if (earlier) return { ...(await earlier), replayed: true }

    const tool = this.resolveTool(call.tool, who.caller)
    if (!tool) throw new ExecutionRejected('unknown_tool', `Unknown tool: ${call.tool}.`, { tools: [call.tool] })
    // Claimed before the tool is called, so that two commits sent together make one call.
    const running = (async (): Promise<Omit<Committed, 'replayed'>> => {
      const base = { executionId: params.executionId, prepared: call.id, hash: call.hash, tool: call.tool, committedAt: new Date().toISOString() }
      try {
        const result = await tool.call(call.arguments, who.signal ?? new AbortController().signal)
        const ok = result.isError !== true
        return { ...base, outcome: ok ? 'ok' : 'tool_error', applied: ok ? 'yes' : tool.atomic ? 'no' : 'unknown', result }
      } catch (e) {
        return { ...base, outcome: 'protocol_error', applied: 'unknown', result: { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] } }
      }
    })()
    this.done.set(key, running)
    return { ...(await running), replayed: false }
  }
}
