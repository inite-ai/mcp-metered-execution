import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ExecutionRejected } from '../src/engine.ts'
import { STEP_UNIT } from '../src/model.ts'
import { SETTINGS, billingServer, params } from './fixture.ts'

/**
 * Steps, the draft's `computeUnits`: computation counted by the interpreter and not by a clock. The numbers below are what
 * quickjs-emscripten 0.32 counts; they are written out because the point of a step is that
 * anyone who runs the program again in the same interpreter gets them.
 */
const who = { caller: 'alice' }
const METERED = {
  ...SETTINGS,
  dimensions: { ...SETTINGS.dimensions, wallTimeMs: { max: 20_000, default: 20_000 }, computeUnits: { max: 10_000, default: 2_000, unit: STEP_UNIT } },
}
const SOLD = { ...METERED, dimensions: { ...METERED.dimensions, computeUnits: { ...METERED.dimensions.computeUnits, price: '0.0001' } } }
const loop = (n: number) => `export default async () => { let s = 0; for (let i = 0; i < ${n}; i++) s += i; return s }`
const READS = { effects: ['read' as const], tools: { list_customers: {}, list_invoices: {} } }
const WRITES = { effects: ['read' as const, 'write' as const], tools: { list_customers: {}, send_reminder: {} } }
const run = (settings: typeof METERED, program: string, over: Parameters<typeof params>[1] = {}) => billingServer(settings).executor.run(params(program, over), who)

test('the same program uses the same number of steps every time', async () => {
  const a = await run(METERED, loop(1_000_000))
  const b = await run(METERED, loop(1_000_000))
  assert.equal(a.status, 'completed')
  assert.equal(a.receipt.usage.computeUnits, b.receipt.usage.computeUnits)
  assert.equal(a.receipt.usage.computeUnits, 201)
  assert.equal(a.receipt.limits.computeUnits, 2_000)
  // A clock does not agree with itself; that is why it is a limit here and not a price.
  assert.equal(typeof a.receipt.usage.wallTimeMs, 'number')
})

test('more work is more steps, and a program that does nothing uses almost none', async () => {
  const idle = await run(METERED, 'export default async () => 1')
  const small = await run(METERED, loop(100_000))
  const large = await run(METERED, loop(1_000_000))
  assert.ok(idle.receipt.usage.computeUnits! <= 2, String(idle.receipt.usage.computeUnits))
  assert.equal(small.receipt.usage.computeUnits, 21)
  assert.ok(large.receipt.usage.computeUnits! > 9 * small.receipt.usage.computeUnits!)
})

test('steps depend on what the tools answered, and on nothing else', async () => {
  const program = `export default async ({ tools }) => {
    const { customers } = (await tools.call('list_customers')).structuredContent
    let s = 0
    for (const c of customers) for (let i = 0; i < 200000; i++) s += c.id.length
    return s
  }`
  const a = await run(METERED, program, { grant: READS })
  const b = await run(METERED, program, { grant: READS })
  assert.equal(a.status, 'completed')
  assert.equal(a.receipt.usage.toolCalls, 1)
  assert.equal(a.receipt.usage.computeUnits, b.receipt.usage.computeUnits)
  assert.ok(a.receipt.usage.computeUnits! > 100)
})

test('a program that never ends stops at its step limit, at the same step on every run', async () => {
  const forever = 'export default async () => { for (;;) {} }'
  const a = await run(METERED, forever, { budget: { computeUnits: 300 } })
  const b = await run(METERED, forever, { budget: { computeUnits: 300 } })
  for (const r of [a, b]) {
    assert.equal(r.status, 'budget_exhausted')
    assert.equal(r.error?.dimension, 'computeUnits')
    // Refused before it is counted: usage is never more than the limit.
    assert.equal(r.receipt.usage.computeUnits, 300)
    assert.equal(r.receipt.limits.computeUnits, 300)
    assert.equal(r.receipt.disposition, 'not_executed')
  }
})

test('sold steps: the cost is the tool calls and the steps, and anyone can add it up', async () => {
  const program = `export default async ({ tools }) => {
    const { customers } = (await tools.call('list_customers')).structuredContent
    await tools.call('send_reminder', { invoiceId: 'inv-' + customers[0].id })
    let s = 0; for (let i = 0; i < 500000; i++) s += i
    return s
  }`
  const r = await run(SOLD, program, { grant: WRITES })
  assert.equal(r.status, 'completed')
  const steps = r.receipt.usage.computeUnits!
  assert.ok(steps > 100)
  // One priced call at 0.004 and the steps at 0.0001 each.
  const calls = r.receipt.calls!.reduce((sum, c) => sum + Number(c.cost?.amount ?? 0), 0)
  assert.equal(calls, 0.004)
  assert.equal(Number(r.receipt.usage.cost!.amount).toFixed(4), (0.004 + steps * 0.0001).toFixed(4))
})

test('sold steps stop at the cost limit and never go over it', async () => {
  const r = await run(SOLD, loop(100_000_000), { budget: { cost: { amount: '0.01', currency: 'USD' } } })
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error?.dimension, 'cost')
  assert.equal(r.receipt.usage.computeUnits, 100)
  assert.equal(r.receipt.usage.cost!.amount, '0.01')
})

test('a tool the steps have left no money for is not called', async () => {
  const program = `export default async ({ tools }) => {
    let s = 0; for (let i = 0; i < 300000; i++) s += i
    await tools.call('send_reminder', { invoiceId: 'inv-c1' })
    return s
  }`
  // 61 steps at 0.0001 leave less than the 0.004 the call costs.
  const r = await run(SOLD, program, { grant: WRITES, budget: { cost: { amount: '0.009', currency: 'USD' } } })
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error?.dimension, 'cost')
  assert.equal(r.receipt.usage.toolCalls, 0)
})

test('what a step does not see: work inside one native call', async () => {
  // Five megabytes built by one call to repeat() is no loop of the program's. Memory and
  // output are what bound it, which is why they stay limits beside steps.
  const r = await run(METERED, 'export default async () => "x".repeat(5000000).length')
  assert.equal(r.status, 'completed')
  assert.ok(r.receipt.usage.computeUnits! <= 2, String(r.receipt.usage.computeUnits))
})

test('a server that does not meter steps says so, and its receipts carry none', async () => {
  const { executor } = billingServer()
  await assert.rejects(
    () => executor.run(params(loop(10), { budget: { computeUnits: 10 } }), who),
    (e) => e instanceof ExecutionRejected && e.reason === 'unsupported_dimension',
  )
  const r = await executor.run(params(loop(10)), who)
  assert.equal(r.receipt.usage.computeUnits, undefined)
  assert.equal(r.receipt.limits.computeUnits, undefined)
  await assert.rejects(
    () => run(METERED, loop(10), { budget: { computeUnits: 1.5 } }),
    (e) => e instanceof ExecutionRejected && e.reason === 'unsupported_dimension',
  )
})

test('the capability names the unit and the price of a step', async () => {
  const cap = billingServer(SOLD).executor.capability() as { dimensions: { computeUnits: Record<string, unknown> } }
  assert.deepEqual(cap.dimensions.computeUnits, { max: 10_000, default: 2_000, unit: 'quickjs-interrupt', price: '0.0001' })
})
