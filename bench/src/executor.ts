import { MeteredExecutor, type ExecutionResult } from '../../reference/src/engine.ts'
import { PreparedCalls, type Committed } from '../../reference/src/prepared.ts'
import { loadQuickJS } from '../../reference/src/quickjs.ts'
import { buildTools, type ToolDef, type World } from './data.ts'

/** What a program in the benchmark may spend. The host sets this; the model does not see a way to change it. */
export const BUDGET = { toolCalls: 300, wallTimeMs: 20_000, outputBytes: 16_384 }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * `latencyMs` is how long every tool call takes, wherever it is made from: a direct call waits it
 * in the harness, a call inside a program waits it inside the executor. Zero is the published run.
 *
 * `writes` adds one tool that changes something, `send_reminder`, and the list of what it sent. A
 * program may prepare it and may not call it; `commit` makes the calls a finished program prepared.
 */
export const SEND_REMINDER: ToolDef = {
  name: 'send_reminder',
  description: 'Send the customer a payment reminder for one overdue invoice. Returns {sent: invoiceId}. Fails for an invoice that is not overdue. A person approves each reminder before it goes out.',
  input_schema: { type: 'object', properties: { invoiceId: { type: 'string', description: 'Invoice id, e.g. INV-00042' } }, required: ['invoiceId'], additionalProperties: false },
}

export function executorFor(world: World, unconnected: ToolDef[] = [], latencyMs = 0, writes = false) {
  const tools = buildTools(world)
  const sent: string[] = []
  if (writes) {
    tools.defs.push(SEND_REMINDER)
    tools.host.set(SEND_REMINDER.name, {
      effect: 'write',
      atomic: true,
      call: async (args) => {
        const invoice = world.invoices.find((i) => i.id === args.invoiceId)
        const fail = (text: string) => ({ isError: true, content: [{ type: 'text', text }], structuredContent: { error: text } })
        if (!invoice) return fail(`No invoice ${String(args.invoiceId)}.`)
        if (invoice.status !== 'overdue') return fail(`Invoice ${invoice.id} is ${invoice.status}, not overdue.`)
        sent.push(invoice.id)
        return { content: [{ type: 'text', text: JSON.stringify({ sent: invoice.id }) }], structuredContent: { sent: invoice.id } }
      },
      // The soft run: a program learns when it prepares a reminder that the invoice is not overdue.
      simulate: async (args) => {
        const invoice = world.invoices.find((i) => i.id === args.invoiceId)
        const fail = (text: string) => ({ isError: true, content: [{ type: 'text', text }] })
        if (!invoice) return { result: fail(`No invoice ${String(args.invoiceId)}.`) }
        if (invoice.status !== 'overdue') return { result: fail(`Invoice ${invoice.id} is ${invoice.status}, not overdue.`), basis: invoice.status }
        return { result: { content: [{ type: 'text', text: JSON.stringify({ sent: invoice.id }) }], structuredContent: { sent: invoice.id } }, basis: invoice.status }
      },
    })
  }
  for (const d of unconnected)
    tools.host.set(d.name, { effect: 'read', call: async () => ({ isError: true, content: [{ type: 'text', text: `${d.name} is not connected in this workspace.` }] }) })
  if (latencyMs > 0)
    for (const [name, t] of tools.host)
      tools.host.set(name, { ...t, call: async (args, signal) => (await sleep(latencyMs), t.call(args, signal)) })
  const executor = new MeteredExecutor(
    { dimensions: { wallTimeMs: { max: 30_000 }, toolCalls: { max: 300 }, outputBytes: { max: 16_384 }, memoryBytes: { max: 64 << 20 } }, effects: ['read'], receiptTtlMs: 60_000, maxProgramBytes: 65_536 },
    (name) => tools.host.get(name),
    loadQuickJS,
  )
  const grant = { effects: ['read' as const], tools: Object.fromEntries([...tools.host.entries()].map(([name, t]) => [name, t.effect === 'read' ? {} : { prepare: true }])) }
  const prepared = new PreparedCalls(executor, (name) => tools.host.get(name))
  /** Makes every call a finished program prepared, as a host does once the list is approved. */
  const commit = async (r: ExecutionResult): Promise<Committed[]> => {
    const out: Committed[] = []
    for (const p of r.receipt.prepared ?? []) out.push(await prepared.commit({ executionId: r.executionId, prepared: p.id, hash: p.hash }, { caller: 'bench' }))
    return out
  }
  const run = (program: string, input?: unknown): Promise<ExecutionResult> =>
    executor.run({ executionId: crypto.randomUUID(), runtime: 'javascript', program, input, grant, budget: BUDGET }, { caller: 'bench' })
  return { ...tools, run, commit, sent, executor }
}
