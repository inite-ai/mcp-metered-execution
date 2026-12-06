import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { EXTENSION_ID } from '../src/engine.ts'
import { commitAllPrepared, meteredExecutionCapability, runProgram } from '../src/client.ts'
import { billingServer, params } from './fixture.ts'

/**
 * A server that has transactions commits a list of prepared calls in one: the check of what each
 * call was prepared on and the calls themselves see the same state, and a call that does not
 * succeed undoes the ones before it.
 */
const who = { caller: 'tester' }
const grant = { effects: ['read' as const], tools: { charge: { prepare: true }, archive: { prepare: true } } }
const server = () => billingServer(undefined, { transactional: true })

test('a list commits in one transaction, and the result says so', async () => {
  const { executor, metered, balances, archived, transactions } = server()
  const r = await executor.run(params(`export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c1', amount: 30 }); await tools.prepare('charge', { customerId: 'c1', amount: 30 }); await tools.prepare('archive', { id: 'a' }) }`, { grant }), who)
  const done = await metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  assert.equal(done.atomic, true)
  assert.deepEqual(done.committed.map((c) => [c.prepared, c.outcome, c.applied]), [['p1', 'ok', 'yes'], ['p2', 'ok', 'yes'], ['p3', 'ok', 'yes']])
  assert.deepEqual([balances.c1!.amount, archived, transactions], [40, ['a'], ['commit']])
})

test('a call that does not succeed undoes the calls before it: nothing is applied', async () => {
  const { executor, metered, balances, archived, transactions } = server()
  const r = await executor.run(params(`export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c1', amount: 30 }); await tools.prepare('archive', { id: 'a' }); await tools.prepare('archive', { id: 'bad' }); await tools.prepare('archive', { id: 'c' }) }`, { grant }), who)
  const done = await metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  assert.equal(done.atomic, true)
  assert.deepEqual(done.committed, [])
  assert.deepEqual(done.notCommitted, ['p1', 'p2', 'p3', 'p4'])
  assert.deepEqual([done.rolledBack!.prepared, done.rolledBack!.outcome], ['p3', 'tool_error'])
  assert.deepEqual([balances.c1!, archived, transactions], [{ amount: 100, version: 1 }, [], ['rollback']], 'the charge and the first archive were undone')
})

test('a stale list is refused inside the transaction, and a list that was undone or refused can be committed later', async () => {
  const { executor, metered, balances, transactions } = server()
  const r = await executor.run(params(`export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c2', amount: 10 }) }`, { grant }), who)
  balances.c2!.version++
  await assert.rejects(metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who), { reason: 'stale' })
  assert.deepEqual([balances.c2!.amount, transactions], [50, ['rollback']])
  balances.c2!.version--
  const done = await metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  assert.equal(done.committed.length, 1)
  assert.equal(balances.c2!.amount, 40)
})

test('a committed list answers the same again and runs nothing; two commits sent together make one transaction', async () => {
  const { executor, metered, balances, transactions } = server()
  const r = await executor.run(params(`export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c1', amount: 25 }) }`, { grant }), who)
  const ask = () => metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who)
  const [a, b] = await Promise.all([ask(), ask()])
  assert.deepEqual([a.committed[0]!.replayed, b.committed[0]!.replayed].sort(), [false, true])
  assert.equal((await ask()).committed[0]!.replayed, true)
  assert.deepEqual([balances.c1!.amount, transactions], [75, ['commit']])
  // One by one still works afterwards, as a repeat.
  const p = r.receipt.prepared![0]!
  assert.equal((await metered.prepared.commit({ executionId: r.executionId, prepared: p.id, hash: p.hash }, who)).replayed, true)
})

test('calls committed one by one cannot be finished as one transaction', async () => {
  const { executor, metered } = server()
  const r = await executor.run(params(`export default async ({ tools }) => { await tools.prepare('archive', { id: 'a' }); await tools.prepare('archive', { id: 'b' }) }`, { grant }), who)
  const p = r.receipt.prepared![0]!
  await metered.prepared.commit({ executionId: r.executionId, prepared: p.id, hash: p.hash }, who)
  await assert.rejects(metered.prepared.commitAll({ executionId: r.executionId, hash: r.receipt.preparedHash! }, who), { reason: 'partly_committed' })
})

test('the server says which kind of commit it offers, and it works over the wire', async () => {
  for (const [transactional, kind] of [[true, 'atomic'], [false, 'checked']] as const) {
    const { newServer, balances } = billingServer(undefined, { transactional })
    const handler = createMcpHandler(() => newServer(), { legacy: 'reject' })
    const transport = new StreamableHTTPClientTransport(new URL('http://billing.test/mcp'), { fetch: async (url, init) => handler.fetch(new Request(url as string | URL, init as RequestInit)) })
    const client = new Client({ name: 'test-host', version: '0.1.0' }, { capabilities: meteredExecutionCapability, versionNegotiation: { mode: 'auto' } })
    await client.connect(transport)
    assert.equal((client.getServerCapabilities() as { extensions: Record<string, { commit: string }> }).extensions[EXTENSION_ID]!.commit, kind)
    const r = await runProgram(client, params(`export default async ({ tools }) => { await tools.prepare('charge', { customerId: 'c1', amount: 5 }) }`, { grant }))
    const done = await commitAllPrepared(client, r.executionId, r.receipt.preparedHash!)
    assert.equal(done.atomic, transactional)
    assert.equal(balances.c1!.amount, 95)
  }
})
