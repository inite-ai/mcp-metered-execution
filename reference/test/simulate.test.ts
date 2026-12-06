import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { canonicalJson, listHash, sha256 } from '../src/engine.ts'
import { commitAllPrepared, meteredExecutionCapability, runProgram } from '../src/client.ts'
import { billingServer, params } from './fixture.ts'

/**
 * Soft run, then commit. A tool that can be simulated is run without its effect when a program
 * prepares a call of it. The program sees what the call would return and can go on from there; a
 * call that would fail is not recorded; and the commit is refused if the state the call was
 * simulated on has changed since.
 */
const who = { caller: 'tester' }
const grant = { effects: ['read' as const], tools: { charge: { prepare: true }, archive: { prepare: true }, list_customers: {} } }
const run = (executor: ReturnType<typeof billingServer>['executor'], program: string) => executor.run(params(program, { grant }), who)

test('a prepared call is simulated: the program sees its result, the receipt keeps it, and nothing is applied', async () => {
  const { executor, balances } = billingServer()
  const r = await run(executor, `export default async ({ tools }) => (await tools.prepare('charge', { customerId: 'c1', amount: 60 })).result.structuredContent`)
  assert.deepEqual(r.output, { balance: 40 })
  assert.equal(balances.c1!.amount, 100, 'the real balance is untouched')
  const p = r.receipt.prepared![0]!
  assert.deepEqual(p.simulated!.structuredContent, { balance: 40 })
  assert.equal(p.terms.basis, 'c1@1')
  assert.equal(p.hash, sha256(canonicalJson(p.terms)).slice(7), 'the hash covers the state the call was simulated on')
  assert.deepEqual(r.receipt.effects, { applied: 0, unknown: 0, notApplied: 0 })
})

test('a simulated call sees the ones before it, and one that would fail is answered to the program and not recorded', async () => {
  const { executor, balances } = billingServer()
  const r = await run(
    executor,
    `export default async ({ tools }) => {
      const out = []
      for (const amount of [60, 60, 40]) {
        try { out.push((await tools.prepare('charge', { customerId: 'c1', amount })).result.structuredContent.balance) } catch (e) { out.push(e.code + ': ' + e.message) }
      }
      return out
    }`,
  )
  assert.deepEqual(r.output, [40, 'would_fail: Balance 40 is less than 60.', 0])
  assert.deepEqual(r.receipt.prepared!.map((p) => p.arguments.amount), [60, 40])
  assert.equal(balances.c1!.amount, 100)
})

test('a program decides from simulated results what to prepare next', async () => {
  const { executor, metered, balances } = billingServer()
  const r = await run(
    executor,
    `export default async ({ tools }) => {
      const left = (await tools.prepare('charge', { customerId: 'c2', amount: 50 })).result.structuredContent.balance
      if (left === 0) await tools.prepare('archive', { id: 'c2' })
      return left
    }`,
  )
  assert.deepEqual(r.receipt.prepared!.map((p) => p.tool), ['charge', 'archive'])
  const done = await metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  assert.deepEqual(done.committed.map((c) => [c.tool, c.outcome]), [['charge', 'ok'], ['archive', 'ok']])
  assert.equal(balances.c2!.amount, 0)
})

test('a commit is refused as stale when the state changed after the soft run, and applies nothing', async () => {
  const { executor, metered, balances } = billingServer()
  const r = await run(executor, `export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c1', amount: 60 }); await tools.prepare('charge', { customerId: 'c2', amount: 10 }) }`)
  const [p1, p2] = r.receipt.prepared!
  // Somebody else charges c1 in between. The prepared charge would still succeed; it is refused all the same.
  await metered.executor.run(params(`export default async ({ tools }) => tools.call('charge', { customerId: 'c1', amount: 5 })`, { grant: { effects: ['read', 'write'], tools: { charge: {} } } }), who)
  assert.equal(balances.c1!.amount, 95)

  await assert.rejects(metered.prepared.commit({ executionId: r.executionId, prepared: p1!.id, hash: p1!.hash }, who), (e: { reason: string; data: { prepared: string[] } }) => e.reason === 'stale' && e.data.prepared[0] === 'p1')
  await assert.rejects(metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who), (e: { reason: string; data: { prepared: string[] } }) => e.reason === 'stale' && e.data.prepared.join() === 'p1')
  assert.deepEqual([balances.c1!.amount, balances.c2!.amount], [95, 50], 'the list was refused whole: the fresh call was not made either')

  // The call that is still fresh can be committed by itself.
  const one = await metered.prepared.commit({ executionId: r.executionId, prepared: p2!.id, hash: p2!.hash }, who)
  assert.equal(one.outcome, 'ok')
  assert.equal(balances.c2!.amount, 40)
})

test('the list is named by one hash, made in order once, and repeating it runs nothing', async () => {
  const { executor, metered, balances, archived } = billingServer()
  const r = await run(executor, `export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c1', amount: 30 }); await tools.prepare('archive', { id: 'a' }); await tools.prepare('charge', { customerId: 'c2', amount: 20 }) }`)
  assert.equal(r.receipt.preparedHash, listHash(r.receipt.prepared!))
  await assert.rejects(metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.prepared![0]!.hash }, who), { reason: 'hash_mismatch' })

  const first = await metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  assert.deepEqual(first.committed.map((c) => [c.prepared, c.outcome, c.replayed]), [['p1', 'ok', false], ['p2', 'ok', false], ['p3', 'ok', false]])
  assert.deepEqual(first.notCommitted, [])
  const again = await metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  assert.deepEqual(again.committed.map((c) => c.replayed), [true, true, true])
  assert.deepEqual([balances.c1!.amount, balances.c2!.amount, archived], [70, 30, ['a']])
})

test('a list stops at the first call that does not succeed, and says what was not made', async () => {
  const { executor, metered, archived } = billingServer()
  const r = await run(executor, `export default async ({ tools }) => { for (const id of ['a', 'bad', 'c']) await tools.prepare('archive', { id }) }`)
  const done = await metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  assert.deepEqual(done.committed.map((c) => [c.prepared, c.outcome, c.applied]), [['p1', 'ok', 'yes'], ['p2', 'tool_error', 'no']])
  assert.deepEqual(done.notCommitted, ['p3'])
  assert.deepEqual(archived, ['a'])
})

test('over the wire: one request commits the list', async () => {
  const { newServer, balances } = billingServer()
  const handler = createMcpHandler(() => newServer(), { legacy: 'reject' })
  const transport = new StreamableHTTPClientTransport(new URL('http://billing.test/mcp'), { fetch: async (url, init) => handler.fetch(new Request(url as string | URL, init as RequestInit)) })
  const client = new Client({ name: 'test-host', version: '0.1.0' }, { capabilities: meteredExecutionCapability, versionNegotiation: { mode: 'auto' } })
  await client.connect(transport)
  const r = await runProgram(client, params(`export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c1', amount: 1 }); await tools.prepare('charge', { customerId: 'c1', amount: 2 }) }`, { grant }))
  const done = await commitAllPrepared(client, r.executionId, r.receipt.preparedHash!)
  assert.equal(done.committed.length, 2)
  assert.equal(balances.c1!.amount, 97)
})
