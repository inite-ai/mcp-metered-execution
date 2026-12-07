/** The calls a client makes. The host sets grant and budget; the model only writes `program`. */
import type { Client } from '@modelcontextprotocol/client'
import { z } from 'zod'
import { EXTENSION_ID, type ExecutionResult, type RunParams } from './engine.ts'
import type { Committed, CommittedList } from './prepared.ts'
import type { Standing, StandingEvent, StandingParams, Woken } from './standing.ts'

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

/** Records a standing grant: what an event may start with nobody there. The answer carries the hash a wake-up names. */
export async function grantStanding(client: Client, params: StandingParams): Promise<Standing> {
  return (await client.request({ method: 'execution/grant', params: params as never }, z.looseObject({ standingId: z.string(), hash: z.string() }))) as unknown as Standing
}

/** An event arrived: starts the standing program for it once. A repeat of the same event answers what the first did. */
export async function wake(client: Client, standing: { standingId: string; hash: string }, event: StandingEvent): Promise<Woken> {
  const Shape = z.looseObject({ executionId: z.string(), replayed: z.boolean(), execution: z.looseObject({}) })
  return (await client.request({ method: 'execution/wake', params: { standingId: standing.standingId, hash: standing.hash, event } as never }, Shape)) as unknown as Woken
}
