/**
 * One task on Evoru's MCP server done two ways, with no model in the loop:
 * the best lots of a list, then each lot's card, reduced to a few figures.
 *
 *   direct:  one tools/call per read; every result would enter a model's context.
 *   program: one execution/run; the server makes the reads and only the output comes back.
 *
 * The server needs a signed-in caller. The token is read from a file and never printed:
 *
 *   EVORU_TOKEN_FILE=~/.evoru-dev-token npx tsx examples/evoru-live.ts [repetitions] [url]
 */
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { getExecution, meteredExecutionCapability, runProgram } from '../src/client.ts'
import { EXTENSION_ID } from '../src/engine.ts'

const REPS = Number(process.argv[2] ?? 3)
const URL_ = process.argv[3] ?? 'https://dev.evoru.ai/mcp'
const tokenFile = (process.env.EVORU_TOKEN_FILE ?? '~/.evoru-dev-token').replace(/^~/, homedir())
const token = readFileSync(tokenFile, 'utf8').trim()
const N = 10
const FIND = { limit: N, sort: 'score' }

const PROGRAM = `export default async ({ tools, input }) => {
  const found = (await tools.call('find_good_buys', input.find)).structuredContent
  const rows = []
  for (const it of found.items) {
    const r = await tools.call('get_lot', { lot_id: it.lot_id })
    if (r.isError) { rows.push({ lot: it.lot_id, error: r.content[0].text.slice(0, 80) }); continue }
    const lot = r.structuredContent
    rows.push({
      title: lot.title,
      price: lot.sale.amount, currency: lot.sale.currency, per_m2: lot.sale.per_m2,
      band: lot.buy_signal && lot.buy_signal.band,
      yield_pct: lot.buy_signal && lot.buy_signal.gross_yield_pct,
      photos: lot.current_listing.photos,
      possible_duplicates: lot.duplicates.possible_duplicate_of.length,
    })
  }
  return { of: found.items.length, rows }
}`

const chars = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v)).length
const textOf = (r: { content?: unknown }) => ((r.content as { text?: string }[]) ?? []).map((c) => c.text ?? '').join('\n')
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

const client = new Client({ name: 'metered-execution-reference', version: '0.1.0' }, { capabilities: meteredExecutionCapability, versionNegotiation: { mode: 'auto' } })
await client.connect(new StreamableHTTPClientTransport(new URL(URL_), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))

const advertised = (client.getServerCapabilities()?.extensions as Record<string, unknown> | undefined)?.[EXTENSION_ID]
if (!advertised) {
  console.error(`${URL_} does not advertise ${EXTENSION_ID}.`)
  process.exit(1)
}
console.log('advertised:', JSON.stringify(advertised))

const direct = { ms: [] as number[], chars: 0, calls: 0 }
const program = { ms: [] as number[], chars: 0, serverMs: [] as number[] }
let last: Awaited<ReturnType<typeof runProgram>> | undefined

for (let i = 0; i < REPS; i++) {
  let t0 = Date.now()
  const found = await client.callTool({ name: 'find_good_buys', arguments: FIND })
  direct.chars = chars(FIND) + chars(textOf(found))
  direct.calls = 1
  for (const it of (found.structuredContent as { items: { lot_id: string }[] }).items) {
    const args = { lot_id: it.lot_id }
    const lot = await client.callTool({ name: 'get_lot', arguments: args })
    direct.chars += chars(args) + chars(textOf(lot))
    direct.calls++
  }
  direct.ms.push(Date.now() - t0)

  t0 = Date.now()
  const result = await runProgram(client, {
    executionId: crypto.randomUUID(),
    runtime: 'javascript',
    program: PROGRAM,
    input: { find: FIND },
    grant: { effects: ['read'], tools: { find_good_buys: { maxCalls: 1 }, get_lot: { maxCalls: N } } },
    budget: { toolCalls: N + 1, wallTimeMs: 20_000, outputBytes: 16_384 },
  })
  program.ms.push(Date.now() - t0)
  if (result.status !== 'completed') {
    console.error(JSON.stringify(result, null, 2))
    process.exit(1)
  }
  program.chars = chars(PROGRAM) + chars({ find: FIND }) + chars(result.output)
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
  `receipt: ${receipt.disposition}; ${receipt.usage.toolCalls} calls of ${receipt.limits.toolCalls} allowed; cost ${JSON.stringify(receipt.usage.cost)}; ` +
    `${nestedBytes} bytes of tool results stayed on the server; output ${receipt.usage.outputBytes} bytes; ` +
    `execution/get returned the same receipt: ${JSON.stringify(again.receipt) === JSON.stringify(receipt)}`,
)
