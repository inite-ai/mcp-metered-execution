/**
 * The same task as atlas-demo.ts, with the program run by the INITE Atlas itself:
 * `execution/run` on the live door, not a gateway on this machine.
 *
 *   direct:  one tools/call per read; every result would enter a model's context.
 *   program: one execution/run; the server makes the reads and only the output comes back.
 *
 * No model is in the loop: this measures what crosses the wire and how long it takes,
 * not whether a model writes the program well (see the draft's Evaluation).
 *
 *   npx tsx examples/atlas-live.ts [repetitions]
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { getExecution, meteredExecutionCapability, runProgram } from '../src/client.ts'
import { EXTENSION_ID } from '../src/engine.ts'

const ATLAS = 'https://inite.ai/api/mcp/atlas'
const REPS = Number(process.argv[2] ?? 3)
const N = 12
const SEARCH = { category: 'coding', slices: ['free-plan'], limit: N }

const PROGRAM = `export default async ({ tools, input }) => {
  const found = (await tools.call('atlas_search', input.search)).structuredContent
  const rows = []
  for (const t of found.tools) {
    const card = (await tools.call('atlas_lookup', { tool: t.domain })).structuredContent
    const p = card.pricing && card.pricing.startsAt
    rows.push({
      name: card.name,
      domain: card.domain,
      paidFrom: p ? p.amount + ' ' + p.currency + '/' + p.per : null,
      priceRead: card.pricing ? card.pricing.readOn : null,
      mcp: !!(card.interfaces && card.interfaces.mcp && card.interfaces.mcp.length),
    })
  }
  return { shelf: 'coding, free plan', of: found.total, rows }
}`

const chars = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v)).length
const textOf = (r: { content?: unknown }) => ((r.content as { text?: string }[]) ?? []).map((c) => c.text ?? '').join('\n')
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

const client = new Client({ name: 'metered-execution-reference', version: '0.1.0' }, { capabilities: meteredExecutionCapability, versionNegotiation: { mode: 'auto' } })
await client.connect(new StreamableHTTPClientTransport(new URL(ATLAS)))

const advertised = (client.getServerCapabilities()?.extensions as Record<string, unknown> | undefined)?.[EXTENSION_ID]
if (!advertised) {
  console.error(`${ATLAS} does not advertise ${EXTENSION_ID}.`)
  process.exit(1)
}
console.log('advertised:', JSON.stringify(advertised))

const direct = { ms: [] as number[], chars: 0, calls: 0 }
const program = { ms: [] as number[], chars: 0, serverMs: [] as number[] }
let last: Awaited<ReturnType<typeof runProgram>> | undefined

for (let i = 0; i < REPS; i++) {
  // ---- direct ----
  let t0 = Date.now()
  const search = await client.callTool({ name: 'atlas_search', arguments: SEARCH })
  direct.chars = chars(SEARCH) + chars(textOf(search))
  direct.calls = 1
  for (const t of (search.structuredContent as { tools: { domain: string }[] }).tools) {
    const args = { tool: t.domain }
    const card = await client.callTool({ name: 'atlas_lookup', arguments: args })
    direct.chars += chars(args) + chars(textOf(card))
    direct.calls++
  }
  direct.ms.push(Date.now() - t0)

  // ---- program, on the server ----
  t0 = Date.now()
  const result = await runProgram(client, {
    executionId: crypto.randomUUID(),
    runtime: 'javascript',
    program: PROGRAM,
    input: { search: SEARCH },
    grant: { effects: ['read'], tools: { atlas_search: { maxCalls: 1 }, atlas_lookup: { maxCalls: N } } },
    budget: { toolCalls: N + 1, wallTimeMs: 10_000, outputBytes: 8192 },
  })
  program.ms.push(Date.now() - t0)
  if (result.status !== 'completed') {
    console.error(JSON.stringify(result, null, 2))
    process.exit(1)
  }
  program.chars = chars(PROGRAM) + chars({ search: SEARCH }) + chars(result.output)
  program.serverMs.push(result.receipt.usage.wallTimeMs)
  last = result
}

const again = await getExecution(client, last!.executionId)
await client.close()

const { receipt } = last!
const nestedBytes = (receipt.calls ?? []).reduce((n, c) => n + (c.resultBytes ?? 0), 0)
console.log(JSON.stringify(last!.output, null, 2))
console.log()
console.table({
  direct: { 'round trips': direct.calls, 'chars into context': direct.chars, '~tokens (chars/4)': Math.round(direct.chars / 4), 'wall ms (median)': median(direct.ms) },
  program: { 'round trips': 1, 'chars into context': program.chars, '~tokens (chars/4)': Math.round(program.chars / 4), 'wall ms (median)': median(program.ms) },
})
console.log(`repetitions: ${REPS}; wall ms direct ${direct.ms.join(', ')}; program ${program.ms.join(', ')}; inside the server ${program.serverMs.join(', ')}`)
console.log(
  `receipt: ${receipt.disposition}; ${receipt.usage.toolCalls} calls of ${receipt.limits.toolCalls} allowed; ` +
    `${nestedBytes} bytes of tool results stayed on the server; output ${receipt.usage.outputBytes} bytes; ` +
    `peak memory ${receipt.usage.memoryBytes} bytes; execution/get returned the same receipt: ${JSON.stringify(again.receipt) === JSON.stringify(receipt)}`,
)
