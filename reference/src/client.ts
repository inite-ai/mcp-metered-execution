/** The calls a client makes. The host sets grant and budget; the model only writes `program`. */
import type { Client } from '@modelcontextprotocol/client'
import { z } from 'zod'
import { EXTENSION_ID, type ExecutionResult, type RunParams } from './engine.ts'
import type { Committed, CommittedList } from './prepared.ts'

/** Pass as `capabilities` when constructing the Client. */
export const meteredExecutionCapability = { extensions: { [EXTENSION_ID]: {} } }

// The receipt is read as the server wrote it; a client that needs guarantees validates what it uses.
const Result = z.looseObject({ executionId: z.string(), status: z.string(), receipt: z.looseObject({}) })

export async function runProgram(client: Client, params: RunParams, options?: { signal?: AbortSignal; timeout?: number }): Promise<ExecutionResult> {
  return (await client.request({ method: 'execution/run', params: params as never }, Result, options)) as unknown as ExecutionResult
}

export async function getExecution(client: Client, executionId: string): Promise<ExecutionResult> {
  return (await client.request({ method: 'execution/get', params: { executionId } }, Result)) as unknown as ExecutionResult
}

/** Makes one prepared call of a finished execution, once. `hash` is the prepared call's own, from the receipt. */
export async function commitPrepared(client: Client, executionId: string, prepared: { id: string; hash: string }): Promise<Committed> {
  const Shape = z.looseObject({ executionId: z.string(), prepared: z.string(), outcome: z.string(), replayed: z.boolean() })
  return (await client.request({ method: 'execution/commit', params: { executionId, prepared: prepared.id, hash: prepared.hash } }, Shape)) as unknown as Committed
}

/** Makes the whole list of prepared calls of a finished execution: checked whole, then in order. `hash` is `receipt.preparedHash`. */
export async function commitAllPrepared(client: Client, executionId: string, hash: string): Promise<CommittedList> {
  const Shape = z.looseObject({ executionId: z.string(), committed: z.array(z.looseObject({})), notCommitted: z.array(z.string()) })
  return (await client.request({ method: 'execution/commit', params: { executionId, hash } }, Shape)) as unknown as CommittedList
}
