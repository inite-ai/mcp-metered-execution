/**
 * The TypeScript client against the Python implementation (../python):
 *
 *   (cd ../python && python examples/billing_server.py 8765) &
 *   npx tsx examples/interop-python.ts [url]
 */
import assert from 'node:assert/strict'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { getExecution, meteredExecutionCapability, runProgram } from '../src/client.ts'
import { EXTENSION_ID, canonicalJson, sha256 } from '../src/engine.ts'

const URL_ = process.argv[2] ?? 'http://127.0.0.1:8765/mcp'
const PROGRAM = `export default async ({ tools, budget }) => {
  const { customers } = (await tools.call('list_customers')).structuredContent
  const sent = []
  for (const c of customers) {
    const { invoices } = (await tools.call('list_invoices', { customerId: c.id })).structuredContent
    for (const inv of invoices) sent.push((await tools.call('send_reminder', { invoiceId: inv.id })).structuredContent.sent)
  }
  let refused; try { await tools.call('delete_everything') } catch (e) { refused = e.code }
  return { sent, refused, left: budget.remaining().cost }
}`

const client = new Client({ name: 'metered-execution-reference', version: '0.1.0' }, { capabilities: meteredExecutionCapability, versionNegotiation: { mode: 'auto' } })
await client.connect(new StreamableHTTPClientTransport(new URL(URL_)))
const advertised = (client.getServerCapabilities()?.extensions as Record<string, unknown> | undefined)?.[EXTENSION_ID]
assert.ok(advertised, 'the server advertises the extension')

const r = await runProgram(client, {
  executionId: crypto.randomUUID(),
  runtime: 'javascript',
  program: PROGRAM,
  grant: { effects: ['read', 'write'], tools: { list_customers: {}, list_invoices: {}, send_reminder: { maxCalls: 5 } } },
  budget: { cost: { amount: '0.05', currency: 'USD' } },
  trace: 'full',
})
assert.equal(r.status, 'completed', JSON.stringify(r.error))
assert.deepEqual(r.output, { sent: ['inv-c1', 'inv-c3'], refused: 'permission_denied', left: { amount: '0.042', currency: 'USD' } })
assert.equal(r.receipt.programDigest, sha256(PROGRAM))
assert.deepEqual(r.receipt.effects, { applied: 2, unknown: 0, notApplied: 0 })
assert.deepEqual(r.receipt.usage.cost, { amount: '0.008', currency: 'USD' })
assert.deepEqual(r.receipt.calls!.map((c) => c.outcome), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'denied'])
for (const c of r.receipt.calls!) assert.equal(c.argumentsDigest, sha256(canonicalJson(c.arguments)), 'both sides digest arguments alike')
assert.equal(r.receipt.usage.outputBytes, Buffer.byteLength(JSON.stringify(r.output)))
assert.deepEqual((await getExecution(client, r.executionId)).receipt, r.receipt)

const refused = await runProgram(client, { executionId: crypto.randomUUID(), runtime: 'javascript', program: PROGRAM, grant: { tools: { send_reminder: {} } } }).catch((e) => e)
assert.equal(refused.code, -32602)
assert.equal(refused.data.reason, 'effect_not_granted')
await client.close()
console.log(`ok: TypeScript client, Python server (${URL_}); ${r.receipt.usage.toolCalls} calls, ${r.receipt.usage.wallTimeMs} ms inside the server`)
