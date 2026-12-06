import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { billingServer } from './fixture.ts'

/**
 * The extension as three ordinary tools, for a client that declares nothing and can only call
 * tools. The model writes these requests, so the server sets the grant: reads may be called,
 * anything else only prepared.
 */
async function plainClient() {
  const { metered, sent, deleted } = billingServer()
  const handler = createMcpHandler(() => metered.attach(newMcp(), { facade: true }), { legacy: 'reject' })
  const transport = new StreamableHTTPClientTransport(new URL('http://billing.test/mcp'), {
    fetch: async (url, init) => handler.fetch(new Request(url as string | URL, init as RequestInit)),
  })
  const client = new Client({ name: 'plain-host', version: '0.1.0' }, { versionNegotiation: { mode: 'auto' } })
  await client.connect(transport)
  return { client, sent, deleted }
}
import { McpServer } from '@modelcontextprotocol/server'
const newMcp = () => new McpServer({ name: 'billing', version: '0.1.0' })

const REMIND = `export default async ({ tools }) => {
  const { customers } = (await tools.call('list_customers', {})).structuredContent
  const out = []
  for (const c of customers) {
    const { invoices } = (await tools.call('list_invoices', { customerId: c.id })).structuredContent
    for (const i of invoices) out.push(await tools.prepare('send_reminder', { invoiceId: i.id }))
  }
  return out
}`

test('a client that declares no extension sees three more tools, and the writing one says so', async () => {
  const { client } = await plainClient()
  const { tools } = await client.listTools()
  const byName = new Map(tools.map((t) => [t.name, t]))
  assert.equal(byName.get('run_program')!.annotations!.readOnlyHint, true)
  assert.equal(byName.get('get_execution')!.annotations!.readOnlyHint, true)
  assert.deepEqual(byName.get('commit_prepared')!.annotations, { readOnlyHint: false, destructiveHint: true, idempotentHint: true })
  assert.ok(byName.has('send_reminder'), 'the tools themselves are still there')
})

test('run_program reads and prepares; commit_prepared writes once', async () => {
  const { client, sent } = await plainClient()
  const run = await client.callTool({ name: 'run_program', arguments: { program: REMIND } })
  const r = run.structuredContent as any
  assert.equal(r.status, 'completed')
  assert.equal(r.receipt.usage.toolCalls, 4)
  assert.equal(r.receipt.prepared.length, 2)
  assert.deepEqual(sent, [])

  const [p1] = r.receipt.prepared
  const args = { executionId: r.executionId, prepared: p1.id, hash: p1.hash }
  const first = (await client.callTool({ name: 'commit_prepared', arguments: args })).structuredContent as any
  const again = (await client.callTool({ name: 'commit_prepared', arguments: args })).structuredContent as any
  assert.deepEqual([first.outcome, first.replayed, again.replayed], ['ok', false, true])
  assert.deepEqual(sent, ['inv-c1'])

  const got = (await client.callTool({ name: 'get_execution', arguments: { executionId: r.executionId } })).structuredContent as any
  assert.deepEqual(got.receipt, r.receipt)
})

test('through the facade a program cannot write, whatever it asks for', async () => {
  const { client, sent, deleted } = await plainClient()
  const program = `export default async ({ tools }) => {
    const codes = []
    for (const [name, args] of [['send_reminder', { invoiceId: 'x' }], ['delete_customer', { id: 'c1' }], ['commit_prepared', {}], ['run_program', { program: '' }]]) {
      try { await tools.call(name, args); codes.push('called') } catch (e) { codes.push(e.code) }
    }
    return codes
  }`
  const r = (await client.callTool({ name: 'run_program', arguments: { program } })).structuredContent as any
  assert.deepEqual(r.output, ['prepare_only', 'prepare_only', 'permission_denied', 'permission_denied'])
  assert.deepEqual([sent, deleted], [[], []])
})

test('a refusal is a tool error with the reason, not a protocol error', async () => {
  const { client } = await plainClient()
  const bad = await client.callTool({ name: 'commit_prepared', arguments: { executionId: 'nope', prepared: 'p1', hash: '0'.repeat(64) } })
  assert.equal(bad.isError, true)
  assert.equal((bad.structuredContent as any).reason, 'unknown_execution')
})
