import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { MeteredExecution } from '../src/server.ts'
import type { ExecutorSettings, RunParams } from '../src/engine.ts'

export const SETTINGS: ExecutorSettings = {
  dimensions: {
    wallTimeMs: { max: 5000, default: 2000 },
    toolCalls: { max: 100, default: 20 },
    outputBytes: { max: 65536, default: 16384 },
    memoryBytes: { max: 32 << 20 },
    cost: { max: '1.00', currency: 'USD' },
  },
  effects: ['read', 'write', 'destructive'],
  receiptTtlMs: 60_000,
  maxProgramBytes: 65536,
}

/** A small billing server: two reads, a priced write, a destructive tool behind approval. */
export function billingServer(settings: ExecutorSettings = SETTINGS) {
  // The whole suite runs twice: in-process, and with METERED_ISOLATED=1 on worker threads.
  const metered = new MeteredExecution(settings, undefined, { isolated: process.env.METERED_ISOLATED === '1' })
  const newServer = () => metered.attach(new McpServer({ name: 'billing', version: '0.1.0' }))
  const sent: string[] = []
  const deleted: string[] = []
  const customers = [
    { id: 'c1', name: 'Acme', email: 'ap@acme.test' },
    { id: 'c2', name: 'Globex', email: 'ap@globex.test' },
    { id: 'c3', name: 'Initech', email: 'ap@initech.test' },
  ]
  const text = (s: string) => [{ type: 'text', text: s }]

  metered.tool('list_customers', { inputSchema: z.object({}), annotations: { readOnlyHint: true } }, () => ({
    content: text(JSON.stringify(customers)),
    structuredContent: { customers },
  }))
  metered.tool('list_invoices', { inputSchema: z.object({ customerId: z.string() }), annotations: { readOnlyHint: true } }, ({ customerId }) => {
    const invoices = customerId === 'c2' ? [] : [{ id: `inv-${customerId}`, overdue: true }]
    return { content: text(JSON.stringify(invoices)), structuredContent: { invoices } }
  })
  metered.tool(
    'send_reminder',
    { inputSchema: z.object({ invoiceId: z.string() }), annotations: { readOnlyHint: false, destructiveHint: false }, price: '0.004' },
    ({ invoiceId }) => {
      sent.push(invoiceId)
      return { content: text('sent'), structuredContent: { sent: invoiceId } }
    },
  )
  metered.tool('delete_customer', { inputSchema: z.object({ id: z.string() }), requiresApproval: true }, ({ id }) => {
    deleted.push(id)
    return { content: text('deleted') }
  })
  metered.tool('slow', { inputSchema: z.object({ ms: z.number() }), annotations: { readOnlyHint: false, destructiveHint: false } }, async ({ ms }) => {
    await new Promise((r) => setTimeout(r, ms))
    return { content: text('done') }
  })
  return { newServer, metered, executor: metered.executor, sent, deleted }
}

let n = 0
export const params = (program: string, over: Partial<RunParams> = {}): RunParams => ({
  executionId: `exec-${++n}`,
  runtime: 'javascript',
  program,
  grant: { effects: ['read'], tools: { list_customers: {}, list_invoices: {} } },
  ...over,
})
