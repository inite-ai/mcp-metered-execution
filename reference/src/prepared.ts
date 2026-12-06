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

/**
 * A server's own transaction: runs `work`, makes everything done through `tx` permanent if it
 * returns, and undoes all of it if it throws. With one, a list commits all or nothing.
 */
export type Transaction = <T>(work: (tx: unknown) => Promise<T>) => Promise<T>

export interface CommittedList {
  executionId: string
  hash: string
  /** True when the list was committed in one transaction: every call applied, or none. */
  atomic: boolean
  /** Set when an atomic commit was undone: the call that did not succeed. Then `committed` is empty and nothing is applied. */
  rolledBack?: { prepared: string; outcome: Outcome; result?: ToolResult }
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
    /** The server's transaction, if it has one. Without it a list is checked whole and then made call by call. */
    private readonly transaction?: Transaction,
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
  private async stale(call: PreparedCall, tool: HostTool, signal: AbortSignal, scratch = new Map<string, unknown>(), tx?: unknown): Promise<string | undefined> {
    if (!tool.simulate || call.terms.basis === undefined) return undefined
    const now = await tool.simulate(call.arguments, signal, scratch, tx)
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
    if (this.transaction) return this.commitAtomic(params, prepared, tools, who)
    const staleIds: string[] = []
    for (const [i, p] of prepared.entries()) if (!has(p) && (await this.stale(p, tools[i]!, signal))) staleIds.push(p.id)
    if (staleIds.length) throw new ExecutionRejected('stale', `Nothing was committed: ${staleIds.length} prepared call(s) can no longer be made as prepared.`, { prepared: staleIds })

    const committed: Committed[] = []
    for (const [i, p] of prepared.entries()) {
      const earlier = has(p)
      const c: Committed = earlier ? { ...(await earlier), replayed: true } : { ...(await this.make(params.executionId, p, tools[i]!, who)), replayed: false }
      committed.push(c)
      if (c.outcome !== 'ok') return { executionId: params.executionId, hash: params.hash, atomic: false, committed, notCommitted: prepared.slice(i + 1).map((x) => x.id) }
    }
    return { executionId: params.executionId, hash: params.hash, atomic: false, committed, notCommitted: [] }
  }

  /**
   * The list in one transaction. The check of what each call was prepared on and the calls
   * themselves see the same state, so nothing can change between them; a call that does not
   * succeed undoes the ones before it. A list that was committed answers the same again.
   */
  private readonly lists = new Map<string, Promise<CommittedList>>()
  private commitAtomic(params: { executionId: string; hash: string }, prepared: PreparedCall[], tools: HostTool[], who: Who): Promise<CommittedList> {
    const listKey = this.key(who.caller, params.executionId, '')
    const earlier = this.lists.get(listKey)
    if (earlier) return earlier.then((l) => ({ ...l, committed: l.committed.map((c) => ({ ...c, replayed: true })) }))
    if (prepared.some((p) => this.done.has(this.key(who.caller, params.executionId, p.id))))
      return Promise.reject(new ExecutionRejected('partly_committed', 'Some of these calls were committed one by one: the rest cannot be committed as one transaction.'))

    const signal = who.signal ?? new AbortController().signal
    const base = { executionId: params.executionId, hash: params.hash, atomic: true }
    class Undo extends Error {
      constructor(readonly list: CommittedList) {
        super('undone')
      }
    }
    const running = this.transaction!(async (tx): Promise<CommittedList> => {
      const scratch = new Map<string, unknown>()
      const staleIds: string[] = []
      for (const [i, p] of prepared.entries()) if (await this.stale(p, tools[i]!, signal, scratch, tx)) staleIds.push(p.id)
      if (staleIds.length) throw new ExecutionRejected('stale', `Nothing was committed: ${staleIds.length} prepared call(s) can no longer be made as prepared.`, { prepared: staleIds })
      const committed: Committed[] = []
      for (const [i, p] of prepared.entries()) {
        const tool = tools[i]!
        const at = { executionId: params.executionId, prepared: p.id, hash: p.hash, tool: p.tool, committedAt: new Date().toISOString(), replayed: false }
        let result: ToolResult
        let outcome: Outcome = 'ok'
        try {
          result = await tool.call(p.arguments, signal, tx)
          if (result.isError) outcome = 'tool_error'
        } catch (e) {
          outcome = 'protocol_error'
          result = { isError: true, content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }] }
        }
        // Thrown, so that the server's transaction undoes the calls before this one.
        if (outcome !== 'ok') throw new Undo({ ...base, committed: [], notCommitted: prepared.map((x) => x.id), rolledBack: { prepared: p.id, outcome, result } })
        committed.push({ ...at, outcome, applied: 'yes', result })
      }
      return { ...base, committed, notCommitted: [] }
    }).catch((e: unknown) => {
      // Undone or refused: nothing is applied, and the list may be tried again.
      this.lists.delete(listKey)
      if (e instanceof Undo) return e.list
      throw e
    })
    this.lists.set(listKey, running)
    return running.then((l) => {
      if (!l.rolledBack) for (const c of l.committed) this.done.set(this.key(who.caller, params.executionId, c.prepared), Promise.resolve(c))
      return l
    })
  }
}
