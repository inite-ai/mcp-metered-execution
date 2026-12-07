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
export function billingServer(settings: ExecutorSettings = SETTINGS, options: { transactional?: boolean; now?: () => number } = {}) {
  // The whole suite runs twice: in-process, and with METERED_ISOLATED=1 on worker threads.
  // A store with transactions, in miniature: what `work` did is kept if it returns and put back if it throws.
  const transactions: string[] = []
  const transaction = async <T>(work: (tx: unknown) => Promise<T>): Promise<T> => {
    const before = { balances: structuredClone(balances), archived: [...archived] }
    try {
      const out = await work('tx')
      transactions.push('commit')
      return out
    } catch (e) {
      Object.assign(balances, before.balances)
      archived.splice(0, archived.length, ...before.archived)
      transactions.push('rollback')
      throw e
    }
  }
  const metered = new MeteredExecution(settings, undefined, { isolated: process.env.METERED_ISOLATED === '1', ...(options.transactional ? { transaction } : {}), ...(options.now ? { now: options.now } : {}) })
  const newServer = () => metered.attach(new McpServer({ name: 'billing', version: '0.1.0' }))
  const sent: string[] = []
  const balances: Record<string, { amount: number; version: number }> = { c1: { amount: 100, version: 1 }, c2: { amount: 50, version: 1 }, c3: { amount: 0, version: 1 } }
  const archived: string[] = []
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
  // A tool that can be simulated: a charge against a balance. A simulated charge sees the simulated charges
  // before it in the same execution (scratch), and its basis is the version of the real balance.
  const charge = { inputSchema: z.object({ customerId: z.string(), amount: z.number().positive() }), annotations: { readOnlyHint: false, destructiveHint: false }, atomic: true }
  const refuse = (s: string) => ({ isError: true, content: text(s) })
  metered.tool(
    'charge',
    {
      ...charge,
      simulate: ({ customerId, amount }, { scratch }) => {
        const b = balances[customerId]
        if (!b) return { result: refuse(`No customer ${customerId}.`) }
        const before = (scratch.get(customerId) as number | undefined) ?? b.amount
        const basis = `${customerId}@${b.version}`
        if (before < amount) return { result: refuse(`Balance ${before} is less than ${amount}.`), basis }
        scratch.set(customerId, before - amount)
        return { result: { content: text(String(before - amount)), structuredContent: { balance: before - amount } }, basis }
      },
    },
    ({ customerId, amount }) => {
      const b = balances[customerId]
      if (!b) return refuse(`No customer ${customerId}.`)
      if (b.amount < amount) return refuse(`Balance ${b.amount} is less than ${amount}.`)
      b.amount -= amount
      b.version++
      return { content: text(String(b.amount)), structuredContent: { balance: b.amount } }
    },
  )
  metered.tool('archive', { inputSchema: z.object({ id: z.string() }), annotations: { readOnlyHint: false, destructiveHint: false }, atomic: true }, ({ id }) => {
    if (id === 'bad') return refuse('Cannot archive bad.')
    archived.push(id)
    return { content: text('archived') }
  })
  return { newServer, metered, executor: metered.executor, sent, deleted, balances, archived, transactions }
}

let n = 0
export const params = (program: string, over: Partial<RunParams> = {}): RunParams => ({
  executionId: `exec-${++n}`,
  runtime: 'javascript',
  program,
  grant: { effects: ['read'], tools: { list_customers: {}, list_invoices: {} } },
  ...over,
})
