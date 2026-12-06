import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ExecutionRejected, canonicalJson } from '../src/engine.ts'
import { billingServer, params } from './fixture.ts'

const who = { caller: 'alice' }
const WRITE = { effects: ['read', 'write'] as const, tools: { list_customers: {}, list_invoices: {}, send_reminder: {} } }
const grantWrite = () => ({ effects: [...WRITE.effects], tools: { ...WRITE.tools } })

const OVERDUE = `export default async ({ tools }) => {
  const { customers } = (await tools.call('list_customers')).structuredContent
  const out = []
  for (const c of customers) {
    const { invoices } = (await tools.call('list_invoices', { customerId: c.id })).structuredContent
    if (invoices.length) out.push({ customer: c.name, overdue: invoices.length })
  }
  return out
}`

async function rejected(p: Promise<unknown>): Promise<ExecutionRejected> {
  try {
    await p
  } catch (e) {
    assert.ok(e instanceof ExecutionRejected, String(e))
    return e
  }
  assert.fail('expected a rejection')
}

test('a read-only program completes and the receipt accounts for every call', async () => {
  const { executor } = billingServer()
  const r = await executor.run(params(OVERDUE), who)
  assert.equal(r.status, 'completed')
  assert.deepEqual(r.output, [
    { customer: 'Acme', overdue: 1 },
    { customer: 'Initech', overdue: 1 },
  ])
  assert.equal(r.receipt.disposition, 'completed')
  assert.equal(r.receipt.usage.toolCalls, 4)
  assert.deepEqual(r.receipt.effects, { applied: 0, unknown: 0, notApplied: 0 })
  assert.deepEqual(
    r.receipt.calls!.map((c) => [c.seq, c.tool, c.effect, c.outcome]),
    [
      [1, 'list_customers', 'read', 'ok'],
      [2, 'list_invoices', 'read', 'ok'],
      [3, 'list_invoices', 'read', 'ok'],
      [4, 'list_invoices', 'read', 'ok'],
    ],
  )
  assert.match(r.receipt.calls![1]!.argumentsDigest!, /^sha256:[0-9a-f]{64}$/)
  assert.equal(r.receipt.calls![1]!.arguments, undefined, 'digest level carries no arguments')
  assert.equal(r.receipt.usage.outputBytes, Buffer.byteLength(JSON.stringify(r.output)))
  assert.ok(r.receipt.usage.memoryBytes > 0)
})

test('the grant is checked before anything runs', async () => {
  const { executor, sent } = billingServer()
  const program = `export default async ({ tools }) => tools.call('send_reminder', { invoiceId: 'x' })`
  const e = await rejected(executor.run(params(program, { grant: { effects: ['read'], tools: { send_reminder: {} } } }), who))
  assert.equal(e.reason, 'effect_not_granted')
  assert.deepEqual(e.data.tools, [{ name: 'send_reminder', effect: 'write' }])
  assert.deepEqual(sent, [])
  assert.equal((await rejected(executor.run(params(program, { grant: { tools: { nope: {} } } }), who))).reason, 'unknown_tool')
  assert.equal((await rejected(executor.run(params(program, { runtime: 'python' }), who))).reason, 'unknown_runtime')
})

test('a tool with no annotations is destructive', async () => {
  const { executor } = billingServer()
  const e = await rejected(executor.run(params('export default async () => 1', { grant: { effects: ['read', 'write'], tools: { delete_customer: {} } } }), who))
  assert.deepEqual(e.data.tools, [{ name: 'delete_customer', effect: 'destructive' }])
})

test('a budget the server cannot enforce is refused', async () => {
  const { executor } = billingServer()
  const run = (budget: Record<string, unknown>) => rejected(executor.run(params(OVERDUE, { budget }), who))
  assert.equal((await run({ computeUnits: 1000 })).reason, 'unsupported_dimension')
  assert.equal((await run({ cost: { amount: '1', currency: 'EUR' } })).reason, 'unsupported_dimension')
})

test('a request above the ceiling is lowered and the receipt says to what', async () => {
  const { executor } = billingServer()
  const r = await executor.run(params(OVERDUE, { budget: { toolCalls: 10_000, cost: { amount: '50', currency: 'USD' } } }), who)
  assert.equal(r.receipt.limits.toolCalls, 100)
  assert.deepEqual(r.receipt.limits.cost, { amount: '1', currency: 'USD' })
})

test('running out of tool calls ends the program; it cannot catch it', async () => {
  const { executor, sent } = billingServer()
  const program = `export default async ({ tools }) => {
    try { for (let i = 0; i < 10; i++) await tools.call('send_reminder', { invoiceId: 'inv-' + i }) }
    catch (e) { return 'caught' }
    return 'finished'
  }`
  const r = await executor.run(params(program, { grant: grantWrite(), budget: { toolCalls: 3 } }), who)
  assert.equal(r.status, 'budget_exhausted')
  assert.deepEqual(r.error, { reason: 'budget_exhausted', message: 'The toolCalls budget ran out.', dimension: 'toolCalls', seq: 3 })
  assert.equal(r.output, undefined)
  assert.equal(r.receipt.usage.toolCalls, 3)
  assert.equal(r.receipt.disposition, 'failed_after_effects')
  assert.deepEqual(r.receipt.effects, { applied: 3, unknown: 0, notApplied: 0 })
  assert.equal(sent.length, 3)
})

test('the cost budget is never overshot', async () => {
  const { executor, sent } = billingServer()
  const program = `export default async ({ tools }) => { for (let i = 0; i < 10; i++) await tools.call('send_reminder', { invoiceId: 'inv-' + i }) }`
  const r = await executor.run(params(program, { grant: grantWrite(), budget: { cost: { amount: '0.01', currency: 'USD' } } }), who)
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error!.dimension, 'cost')
  assert.deepEqual(r.receipt.usage.cost, { amount: '0.008', currency: 'USD' })
  assert.deepEqual(r.receipt.calls![0]!.cost, { amount: '0.004', currency: 'USD' })
  assert.equal(sent.length, 2)
})

test('a program can read what is left and stop on its own', async () => {
  const { executor } = billingServer()
  const program = `export default async ({ tools, budget }) => {
    let n = 0
    while (budget.remaining().toolCalls > 0) { await tools.call('list_customers'); n++ }
    return { n, cost: budget.remaining().cost }
  }`
  const r = await executor.run(params(program, { budget: { toolCalls: 5 } }), who)
  assert.equal(r.status, 'completed')
  assert.deepEqual(r.output, { n: 5, cost: { amount: '1', currency: 'USD' } })
})

test('a busy loop is stopped at the wall-time limit', async () => {
  const { executor } = billingServer()
  const r = await executor.run(params(`export default async () => { try { for (;;) {} } catch (e) { return 'caught' } }`, { budget: { wallTimeMs: 150 } }), who)
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error!.dimension, 'wallTimeMs')
  assert.equal(r.receipt.disposition, 'not_executed')
  assert.ok(r.receipt.usage.wallTimeMs >= 150 && r.receipt.usage.wallTimeMs < 1500, String(r.receipt.usage.wallTimeMs))
})

test('a program that returns after its deadline has still run out of time', async () => {
  const { executor } = billingServer()
  // Too few jumps for the interpreter to poll for interruption, each one a slow native call.
  const late = `export default async () => { const s = 'a'.repeat(1.5e7); let n = 0; for (let i = 0; i < 40; i++) n += s.lastIndexOf('b'); return n }`
  const r = await executor.run(params(late, { grant: { tools: {} }, budget: { wallTimeMs: 50 } }), who)
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error!.dimension, 'wallTimeMs')
  assert.equal(r.output, undefined)
})

test('a call still in flight at the limit is reported as unknown', async () => {
  const { executor } = billingServer()
  const r = await executor.run(
    params(`export default async ({ tools }) => tools.call('slow', { ms: 2000 })`, {
      grant: { effects: ['write'], tools: { slow: {} } },
      budget: { wallTimeMs: 100 },
    }),
    who,
  )
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.receipt.calls![0]!.outcome, 'unknown')
  assert.equal(r.receipt.calls![0]!.applied, 'unknown')
  assert.deepEqual(r.receipt.effects, { applied: 0, unknown: 1, notApplied: 0 })
  assert.equal(r.receipt.disposition, 'failed_after_effects')
})

test('a program that throws after writing says what was applied', async () => {
  const { executor } = billingServer()
  const program = `export default async ({ tools }) => {
    await tools.call('send_reminder', { invoiceId: 'a' })
    await tools.call('send_reminder', { invoiceId: 'b' })
    return undefined.email
  }`
  const r = await executor.run(params(program, { grant: grantWrite() }), who)
  assert.equal(r.status, 'failed')
  assert.equal(r.error!.reason, 'program_error')
  assert.match(r.error!.message, /TypeError/)
  assert.equal(r.error!.seq, 2)
  assert.equal(r.receipt.disposition, 'failed_after_effects')
  assert.equal(r.receipt.effects.applied, 2)
})

test('a failure after reads only is failed_no_effects; a syntax error is not_executed', async () => {
  const { executor } = billingServer()
  const a = await executor.run(params(`export default async ({ tools }) => { await tools.call('list_customers'); throw new Error('no') }`), who)
  assert.equal(a.receipt.disposition, 'failed_no_effects')
  const b = await executor.run(params(`export default async ( => {`), who)
  assert.equal(b.status, 'failed')
  assert.equal(b.error!.reason, 'compile_error')
  assert.equal(b.receipt.disposition, 'not_executed')
  const c = await executor.run(params(`export const x = 1`), who)
  assert.equal(c.error!.reason, 'compile_error')
})

test('calls outside the grant are refused, recorded, and catchable', async () => {
  const { executor, sent, deleted } = billingServer()
  const program = `export default async ({ tools }) => {
    const codes = []
    for (const [name, args] of [['send_reminder', { invoiceId: 'x' }], ['list_invoices', { customerId: 'c1' }], ['list_invoices', { customerId: 'c1' }], ['delete_customer', { id: 'c1' }]]) {
      try { await tools.call(name, args); codes.push('ok') } catch (e) { codes.push(e.code) }
    }
    return codes
  }`
  const r = await executor.run(
    params(program, { grant: { effects: ['read', 'destructive'], tools: { list_invoices: { maxCalls: 1 }, delete_customer: {} } }, trace: 'full' }),
    who,
  )
  assert.deepEqual(r.output, ['permission_denied', 'ok', 'permission_denied', 'approval_required'])
  assert.deepEqual(
    r.receipt.calls!.map((c) => c.outcome),
    ['denied', 'ok', 'denied', 'denied'],
  )
  assert.equal(r.receipt.usage.toolCalls, 1, 'denied calls are not dispatched and not counted')
  assert.deepEqual(r.receipt.calls![3]!.arguments, { id: 'c1' })
  assert.deepEqual([sent, deleted], [[], []])
})

test('approval travels in the grant', async () => {
  const { executor, deleted } = billingServer()
  const program = `export default async ({ tools }) => (await tools.call('delete_customer', { id: 'c3' })).isError`
  const r = await executor.run(params(program, { grant: { effects: ['destructive'], tools: { delete_customer: { approved: true, maxCalls: 1 } } } }), who)
  assert.equal(r.output, false)
  assert.deepEqual(deleted, ['c3'])
  assert.equal(r.receipt.calls![0]!.applied, 'yes')
})

test('bad arguments come back as a tool error the program can read', async () => {
  const { executor } = billingServer()
  const r = await executor.run(params(`export default async ({ tools }) => (await tools.call('list_invoices', { customerId: 7 })).isError`), who)
  assert.equal(r.output, true)
  assert.equal(r.receipt.calls![0]!.outcome, 'tool_error')
})

test('output over the limit is refused whole, not cut', async () => {
  const { executor } = billingServer()
  const r = await executor.run(params(`export default async () => 'x'.repeat(5000)`, { budget: { outputBytes: 1000 } }), who)
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error!.dimension, 'outputBytes')
  assert.equal(r.output, undefined)
})

test('memory is bounded', async () => {
  const { executor } = billingServer()
  const r = await executor.run(params(`export default async () => { const a = []; for (;;) { try { a.push(new Array(10000).fill(a.length)) } catch (e) {} } }`, { budget: { memoryBytes: 4 << 20, wallTimeMs: 5000 } }), who) // the whole time allowed: on a busy machine the default ran out first
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error!.dimension, 'memoryBytes')
})

test('the sandbox has no way out but tools.call', async () => {
  const { executor } = billingServer()
  const program = `export default async () => {
    let imported; try { await import('node:fs'); imported = true } catch { imported = false }
    return [typeof fetch, typeof process, typeof require, typeof XMLHttpRequest, typeof WebSocket, typeof Deno, imported]
  }`
  const r = await executor.run(params(program), who)
  assert.deepEqual(r.output, ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', false])
})

test('an execution is stored under its id, for its caller only, and never runs twice', async () => {
  const { executor, sent } = billingServer()
  const p = params(`export default async ({ tools }) => (await tools.call('send_reminder', { invoiceId: 'once' })).structuredContent`, { grant: grantWrite() })
  const first = await executor.run(p, who)
  assert.deepEqual(executor.get(p.executionId, 'alice'), first)
  assert.equal((await rejected(executor.run(p, who))).reason, 'duplicate_execution')
  assert.deepEqual(sent, ['once'])
  assert.throws(() => executor.get(p.executionId, 'mallory'), (e: ExecutionRejected) => e.reason === 'unknown_execution')
})

test('a cancelled execution keeps its receipt', async () => {
  const { executor } = billingServer()
  const ac = new AbortController()
  const p = params(`export default async ({ tools }) => { await tools.call('send_reminder', { invoiceId: 'a' }); await tools.call('slow', { ms: 3000 }) }`, {
    grant: { effects: ['write'], tools: { send_reminder: {}, slow: {} } },
  })
  const running = executor.run(p, { caller: 'alice', signal: ac.signal })
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(executor.get(p.executionId, 'alice').status, 'running')
  ac.abort()
  const r = await running
  assert.equal(r.status, 'cancelled')
  assert.deepEqual(r.receipt.effects, { applied: 1, unknown: 1, notApplied: 0 })
  assert.equal(executor.get(p.executionId, 'alice').receipt.disposition, 'failed_after_effects')
})

test('calls may run concurrently and unawaited calls are still accounted for', async () => {
  const { executor } = billingServer()
  const program = `export default async ({ tools }) => {
    tools.call('list_customers')
    const all = await Promise.all(['c1', 'c2', 'c3'].map((id) => tools.call('list_invoices', { customerId: id })))
    return all.map((r) => r.structuredContent.invoices.length)
  }`
  const r = await executor.run(params(program), who)
  assert.deepEqual(r.output, [1, 0, 1])
  assert.ok(r.receipt.calls!.every((c) => c.outcome === 'ok'))
})

test('many executions in a row, including ones cut short, leave the engine working', async () => {
  const { executor } = billingServer()
  for (let i = 0; i < 25; i++) {
    const cut = await executor.run(params(`export default async ({ tools }) => { for (;;) await tools.call('list_customers') }`, { budget: { toolCalls: 2 } }), who)
    assert.equal(cut.status, 'budget_exhausted')
  }
  assert.equal((await executor.run(params(OVERDUE), who)).status, 'completed')
})

test('canonical JSON sorts keys at every level', () => {
  assert.equal(canonicalJson({ b: [{ d: 1, c: 2 }], a: 'x', u: undefined }), '{"a":"x","b":[{"c":2,"d":1}]}')
})
