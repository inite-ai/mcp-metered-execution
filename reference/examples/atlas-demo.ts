/**
 * One task against the live INITE Atlas MCP server, done two ways, with no model in the loop.
 *
 *   direct:  the calls a model would make one by one; every result enters its context.
 *   program: the same calls inside one metered execution; only the output enters the context.
 *
 * This is a scripted comparison of what crosses into context, not an evaluation: nothing here
 * measures whether a model writes the program correctly. See the draft's Evaluation Plan.
 *
 *   npx tsx examples/atlas-demo.ts
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { upstreamExecutor } from '../src/gateway.ts'

const ATLAS = 'https://inite.ai/api/mcp/atlas'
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

const client = new Client({ name: 'metered-execution-reference', version: '0.1.0' })
await client.connect(new StreamableHTTPClientTransport(new URL(ATLAS)))

const { executor, tools } = await upstreamExecutor(client, {
  dimensions: { wallTimeMs: { max: 60_000 }, toolCalls: { max: 50 }, outputBytes: { max: 65536 }, memoryBytes: { max: 32 << 20 } },
  effects: ['read'],
  receiptTtlMs: 60_000,
  maxProgramBytes: 65536,
})

// ---- direct ----
let t0 = Date.now()
const search = await client.callTool({ name: 'atlas_search', arguments: SEARCH })
let directChars = chars(SEARCH) + chars(textOf(search))
let directCalls = 1
for (const t of (search.structuredContent as { tools: { domain: string }[] }).tools) {
  const args = { tool: t.domain }
  const card = await client.callTool({ name: 'atlas_lookup', arguments: args })
  directChars += chars(args) + chars(textOf(card))
  directCalls++
}
const directMs = Date.now() - t0

// ---- program ----
t0 = Date.now()
const result = await executor.run(
  {
    executionId: crypto.randomUUID(),
    runtime: 'javascript',
    program: PROGRAM,
    input: { search: SEARCH },
    grant: { effects: ['read'], tools: { atlas_search: { maxCalls: 1 }, atlas_lookup: { maxCalls: N } } },
    budget: { toolCalls: N + 1, wallTimeMs: 45_000, outputBytes: 8192 },
  },
  { caller: 'demo' },
)
const programMs = Date.now() - t0
await client.close()

if (result.status !== 'completed') {
  console.error(JSON.stringify(result, null, 2))
  process.exit(1)
}
const programChars = chars(PROGRAM) + chars({ search: SEARCH }) + chars(result.output)
const { receipt } = result
const nestedBytes = receipt.calls!.reduce((n, c) => n + (c.resultBytes ?? 0), 0)

console.log(JSON.stringify(result.output, null, 2))
console.log()
console.table({
  direct: { 'model round trips': directCalls, 'chars into context': directChars, '~tokens (chars/4)': Math.round(directChars / 4), 'wall ms': directMs },
  program: { 'model round trips': 1, 'chars into context': programChars, '~tokens (chars/4)': Math.round(programChars / 4), 'wall ms': programMs },
})
console.log(`tool definitions on this door: ${tools.length} tools, ${chars(tools)} chars (in context either way)`)
console.log(
  `receipt: ${receipt.disposition}; ${receipt.usage.toolCalls} calls of ${receipt.limits.toolCalls} allowed; ` +
    `${nestedBytes} bytes of tool results stayed in the sandbox; output ${receipt.usage.outputBytes} bytes; ` +
    `effects applied ${receipt.effects.applied}; peak memory ${receipt.usage.memoryBytes} bytes`,
)
