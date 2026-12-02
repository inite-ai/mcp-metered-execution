import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { EXTENSION_ID } from '../src/engine.ts'
import { getExecution, meteredExecutionCapability, runProgram } from '../src/client.ts'
import { billingServer, params } from './fixture.ts'

/** The 2026-07-28 path: a server per request behind createMcpHandler, reached through fetch. */
async function connect(capabilities: Record<string, unknown> = meteredExecutionCapability) {
  const { newServer, sent } = billingServer()
  const wire: { request: any; response: string }[] = []
  const handler = createMcpHandler(() => newServer(), { legacy: 'reject' })
  const transport = new StreamableHTTPClientTransport(new URL('http://billing.test/mcp'), {
    fetch: async (url, init) => {
      const response = await handler.fetch(new Request(url as string | URL, init as RequestInit))
      wire.push({ request: JSON.parse(String((init as RequestInit).body)), response: await response.clone().text() })
      return response
    },
  })
  const client = new Client({ name: 'test-host', version: '0.1.0' }, { capabilities, versionNegotiation: { mode: 'auto' } })
  await client.connect(transport)
  return { client, sent, wire }
}

test('the server advertises the extension with its limits', async () => {
  const { client } = await connect()
  const settings = (client.getServerCapabilities() as { extensions?: Record<string, any> }).extensions?.[EXTENSION_ID]
  assert.deepEqual(settings.runtimes, ['javascript'])
  assert.equal(settings.dimensions.toolCalls.max, 100)
  assert.deepEqual(settings.dimensions.cost, { max: '1.00', currency: 'USD' })
  assert.deepEqual(settings.effects, ['read', 'write', 'destructive'])
})

test('execution/run and execution/get over the wire', async () => {
  const { client, sent, wire } = await connect()
  const p = params(
    `export default async ({ tools, input }) => {
      const { customers } = (await tools.call('list_customers')).structuredContent
      const first = customers.find((c) => c.name === input.name)
      const { invoices } = (await tools.call('list_invoices', { customerId: first.id })).structuredContent
      await tools.call('send_reminder', { invoiceId: invoices[0].id })
      return { reminded: invoices[0].id }
    }`,
    { input: { name: 'Acme' }, grant: { effects: ['read', 'write'], tools: { list_customers: {}, list_invoices: {}, send_reminder: { maxCalls: 1 } } } },
  )
  const r = await runProgram(client, p)
  const exchange = wire.at(-1)!
  assert.equal(exchange.request.method, 'execution/run')
  assert.equal(exchange.request.params._meta['io.modelcontextprotocol/protocolVersion'], '2026-07-28')
  assert.deepEqual(exchange.request.params._meta['io.modelcontextprotocol/clientCapabilities'].extensions, { [EXTENSION_ID]: {} })
  assert.match(exchange.response, /"resultType":"complete"/)
  assert.equal(r.status, 'completed')
  assert.deepEqual(r.output, { reminded: 'inv-c1' })
  assert.deepEqual(r.receipt.effects, { applied: 1, unknown: 0, notApplied: 0 })
  assert.deepEqual(r.receipt.usage.cost, { amount: '0.004', currency: 'USD' })
  assert.deepEqual(sent, ['inv-c1'])

  const again = await getExecution(client, p.executionId)
  assert.deepEqual(again.receipt, r.receipt)
})

test('the same tools stay callable with tools/call', async () => {
  const { client } = await connect()
  const r = await client.callTool({ name: 'list_invoices', arguments: { customerId: 'c1' } })
  assert.deepEqual(r.structuredContent, { invoices: [{ id: 'inv-c1', overdue: true }] })
})

test('a refused request is a JSON-RPC error with a reason, and nothing ran', async () => {
  const { client, sent } = await connect()
  const p = params(`export default async ({ tools }) => tools.call('send_reminder', { invoiceId: 'x' })`, { grant: { tools: { send_reminder: {} } } })
  await assert.rejects(runProgram(client, p), (e: { code?: number; data?: { reason?: string } }) => e.code === -32602 && e.data?.reason === 'effect_not_granted')
  await assert.rejects(getExecution(client, p.executionId), (e: { data?: { reason?: string } }) => e.data?.reason === 'unknown_execution')
  assert.deepEqual(sent, [])
})

test('a client that did not declare the extension is told which capability is missing', async () => {
  const { client } = await connect({})
  await assert.rejects(runProgram(client, params('export default async () => 1')), (e: { code?: number }) => e.code === -32021)
})
