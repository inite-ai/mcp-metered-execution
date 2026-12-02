/** The two calls a client makes. The host sets grant and budget; the model only writes `program`. */
import type { Client } from '@modelcontextprotocol/client'
import { z } from 'zod'
import { EXTENSION_ID, type ExecutionResult, type RunParams } from './engine.ts'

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
