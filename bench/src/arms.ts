/**
 * The four ways a model reaches the same tools.
 *   direct   every definition in context, one model round trip per batch of calls
 *   search   definitions loaded on demand through tool search, then direct calls
 *   program  one tool that runs a program under a budget; the definitions are listed in its description
 *   hybrid   tool search, direct calls and the program tool together: the model chooses
 */
import type Anthropic from '@anthropic-ai/sdk'
import { DISTRACTORS, signature } from './catalog.ts'

import type { ToolDef } from './data.ts'
import { BUDGET } from './executor.ts'

export type Arm = 'direct' | 'search' | 'program' | 'hybrid'
export const ARMS: Arm[] = ['direct', 'search', 'program', 'hybrid']
export const PROGRAM_TOOL = 'run_program'

export const SYSTEM = `You answer questions about a company's customers, invoices and support tickets. Everything you need is behind the tools; none of it is public, so look it up. Today is 2026-11-01.

Finish with the answer as one JSON object in a \`\`\`json block, using exactly the keys the question asks for.`

const PROGRAM_RULES = `Runs a JavaScript program on the server, next to the tools, and returns only what the program returns. Tool results the program reads do not come back to you, so use it when a question needs many calls or large results.

The program is an ES module whose default export is an async function:

  export default async ({ tools, input, budget }) => {
    const r = await tools.call('tool_name', { ...arguments })   // r.structuredContent is the tool's result object; r.isError is true if the tool failed
    return { ... }                                              // JSON-serializable; this is all you get back
  }

Calls may run concurrently with Promise.all. No network, files, timers or imports. Each run may make at most ${BUDGET.toolCalls} tool calls, take ${BUDGET.wallTimeMs / 1000} s, and return ${BUDGET.outputBytes} bytes; a run that would exceed a limit is stopped and says which one. The result is {status, output, error?, usage}.`

const programTool = (listing: string): Anthropic.Messages.Tool => ({
  name: PROGRAM_TOOL,
  description: PROGRAM_RULES + listing,
  input_schema: { type: 'object', properties: { program: { type: 'string', description: 'The source of the ES module.' } }, required: ['program'], additionalProperties: false },
})

/** The write suite: the same tools and one that changes something. */
export const SYSTEM_WRITES = `You work on a company's customers, invoices and support tickets through the tools. Nothing about them is public, so look it up. Today is 2026-11-01. A person approves every action that changes something before it happens.

Do what is asked. Finish with one JSON object in a \`\`\`json block, using exactly the keys the request asks for.`

const PREPARE_RULES = `

A tool that changes something (send_reminder) cannot be called from a program. Instead, \`await tools.prepare('send_reminder', { ...arguments })\` records that exact call and changes nothing yet. When the program has finished, a person is shown the list of prepared calls once, and the approved calls are made exactly as recorded. The result then also has \`committed\`: [{tool, arguments, outcome}], one entry per call that was made.`

export function toolsFor(arm: Arm, real: ToolDef[], around: ToolDef[] = DISTRACTORS, writes = false): Anthropic.Messages.ToolUnion[] {
  // Real tools sit in the middle of the catalog, not at one end.
  const half = Math.floor(around.length / 2)
  const all = [...around.slice(0, half), ...real, ...around.slice(half)]
  const search = { type: 'tool_search_tool_bm25_20251119', name: 'tool_search_tool_bm25' } as const
  switch (arm) {
    case 'direct':
      return all
    case 'search':
      return [search, ...all.map((t) => ({ ...t, defer_loading: true }))]
    case 'program':
      return [programTool(`${writes ? PREPARE_RULES : ''}\n\nTools a program can ${writes ? 'use' : 'call'}:\n${all.map((t) => '- ' + signature(t)).join('\n')}`)]
    case 'hybrid':
      return [search, programTool(`${writes ? PREPARE_RULES : ''}\n\nA program can ${writes ? 'use' : 'call'} any tool that tool search finds, by the same name and with the same arguments.`), ...all.map((t) => ({ ...t, defer_loading: true }))]
  }
}
