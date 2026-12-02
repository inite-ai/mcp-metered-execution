import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MeteredExecution } from '../src/server.ts'
import { SETTINGS, params } from './fixture.ts'
import { z } from 'zod'

const who = { caller: 'alice' }
function server() {
  const metered = new MeteredExecution(SETTINGS, undefined, { isolated: true })
  metered.tool('echo', { inputSchema: z.object({ v: z.number() }), annotations: { readOnlyHint: true } }, ({ v }) => ({ content: [], structuredContent: { v } }))
  metered.tool('write', { inputSchema: z.object({}), annotations: { readOnlyHint: false, destructiveHint: false } }, () => ({ content: [] }))
  return metered.executor
}

test('a program that only computes does not hold the thread that serves requests', async () => {
  const executor = server()
  let ticks = 0
  const timer = setInterval(() => ticks++, 10)
  const r = await executor.run(params(`export default async () => { for (;;) {} }`, { grant: { tools: {} }, budget: { wallTimeMs: 400 } }), who)
  clearInterval(timer)
  assert.equal(r.status, 'budget_exhausted')
  assert.ok(ticks >= 20, `the main thread ran ${ticks} timer ticks in 400 ms`)
})

test('work the interpreter cannot interrupt is ended from outside, and the receipt keeps what was dispatched', async () => {
  const executor = server()
  // QuickJS polls for interruption once per several thousand jumps. A loop whose body is one slow
  // native call therefore runs far past its deadline: in-process, this program takes about six seconds.
  const program = `export default async ({ tools }) => {
    await tools.call('write', {})
    const s = 'a'.repeat(1.5e7)
    let n = 0
    for (let i = 0; i < 400; i++) n += s.lastIndexOf('b')
    return n
  }`
  const started = Date.now()
  const r = await executor.run(params(program, { grant: { effects: ['write'], tools: { write: {} } }, budget: { wallTimeMs: 300 } }), who)
  assert.equal(r.status, 'budget_exhausted')
  assert.equal(r.error!.dimension, 'wallTimeMs')
  assert.ok(Date.now() - started < 2500, `ended after ${Date.now() - started} ms`)
  assert.equal(r.receipt.usage.toolCalls, 1)
  assert.equal(r.receipt.disposition, 'failed_after_effects')
  assert.deepEqual(executor.get(r.executionId, 'alice'), r)
})

test('executions on separate threads run side by side', async () => {
  const executor = server()
  const spin = `export default async ({ tools, input }) => { const t = Date.now(); while (Date.now() - t < 300) {} return (await tools.call('echo', { v: input })).structuredContent.v }`
  const started = Date.now()
  const rs = await Promise.all([1, 2, 3, 4].map((v) => executor.run(params(spin, { input: v, grant: { tools: { echo: {} } }, budget: { wallTimeMs: 3000 } }), who)))
  assert.deepEqual(rs.map((r) => r.output), [1, 2, 3, 4])
  assert.ok(Date.now() - started < 1000, `four 300 ms programs took ${Date.now() - started} ms`)
})
