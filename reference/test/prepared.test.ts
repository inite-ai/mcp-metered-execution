import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { canonicalJson, sha256 } from '../src/engine.ts'
import { commitPrepared, meteredExecutionCapability, runProgram } from '../src/client.ts'
import { billingServer, params } from './fixture.ts'

/**
 * Writes inside a program without a blanket approval.
 *
 * A grant that lets a program write lets it write whatever it decides to, and "approved" on a tool
 * approves every call the program will make of it. Here the program may only prepare its writes:
 * each one comes back whole, under a hash, and is made when somebody commits it. One program, one
 * list of exact actions to decide on, each applied once.
 */
const who = { caller: 'tester' }
const REMIND = `export default async ({ tools }) => {
  const { customers } = (await tools.call('list_customers', {})).structuredContent
  const prepared = []
  for (const c of customers) {
    const { invoices } = (await tools.call('list_invoices', { customerId: c.id })).structuredContent
    for (const i of invoices.filter((i) => i.overdue)) prepared.push(await tools.prepare('send_reminder', { invoiceId: i.id }))
  }
  return { prepared }
}`
const grant = { effects: ['read' as const], tools: { list_customers: {}, list_invoices: {}, send_reminder: { prepare: true } } }

test('a program with a read-only grant prepares its writes, and none of them happens', async () => {
  const { executor, sent } = billingServer()
  const r = await executor.run(params(REMIND, { grant }), who)

  assert.equal(r.status, 'completed')
  assert.deepEqual(sent, [], 'nothing was sent')
  assert.deepEqual(r.receipt.effects, { applied: 0, unknown: 0, notApplied: 0 })
  assert.equal(r.receipt.usage.toolCalls, 4, 'only the reads were dispatched')
  const prepared = r.receipt.prepared!
  assert.deepEqual(
    prepared.map((p) => [p.id, p.tool, p.effect, p.arguments]),
    [
      ['p1', 'send_reminder', 'write', { invoiceId: 'inv-c1' }],
      ['p2', 'send_reminder', 'write', { invoiceId: 'inv-c3' }],
    ],
  )
  // What the program was handed is what the receipt holds: it cannot name a call it did not prepare.
  assert.deepEqual((r.output as any).prepared, prepared.map((p) => ({ prepared: p.id, hash: p.hash })))
})

test('the hash is SHA-256 over the canonical terms: the tool, its arguments, the execution and the price', async () => {
  const { executor } = billingServer()
  const r = await executor.run(params(REMIND, { grant }), who)
  const [p1, p2] = r.receipt.prepared!
  assert.deepEqual(p1!.terms, {
    tool: 'send_reminder',
    argumentsHash: sha256(canonicalJson({ invoiceId: 'inv-c1' })),
    executionId: r.executionId,
    amount: '0.004',
    currency: 'USD',
  })
  assert.equal(p1!.hash, sha256(canonicalJson(p1!.terms)).slice(7))
  assert.match(p1!.hash, /^[0-9a-f]{64}$/)
  assert.notEqual(p1!.hash, p2!.hash)
  // The same call prepared in another execution is another prepared call.
  const again = await executor.run(params(REMIND, { grant }), who)
  assert.notEqual(again.receipt.prepared![0]!.hash, p1!.hash)
})

test('a tool granted for preparing cannot be called, whatever the program tries', async () => {
  const { executor, sent } = billingServer()
  const r = await executor.run(
    params(`export default async ({ tools }) => { try { await tools.call('send_reminder', { invoiceId: 'x' }); return 'called' } catch (e) { return e.code } }`, { grant }),
    who,
  )
  assert.equal(r.output, 'prepare_only')
  assert.deepEqual(sent, [])
  assert.equal(r.receipt.calls![0]!.outcome, 'denied')
})

test('a program cannot prepare a tool the grant does not name, or more than the grant allows', async () => {
  const { executor } = billingServer()
  const r = await executor.run(
    params(
      `export default async ({ tools }) => {
        const codes = []
        for (const [name, args] of [['delete_customer', { id: 'c1' }], ['send_reminder', { invoiceId: 'a' }], ['send_reminder', { invoiceId: 'b' }], ['send_reminder', []]]) {
          try { await tools.prepare(name, args); codes.push('ok') } catch (e) { codes.push(e.code) }
        }
        return codes
      }`,
      { grant: { effects: ['read'], tools: { send_reminder: { prepare: true, maxCalls: 1 } } } },
    ),
    who,
  )
  assert.deepEqual(r.output, ['permission_denied', 'ok', 'permission_denied', 'protocol_error'])
  assert.equal(r.receipt.prepared!.length, 1)
})

test('a tool behind approval can be prepared without the grant approving it: the commit is the approval', async () => {
  const { executor, metered, deleted } = billingServer()
  const r = await executor.run(
    params(`export default async ({ tools }) => tools.prepare('delete_customer', { id: 'c2' })`, { grant: { effects: ['read'], tools: { delete_customer: { prepare: true } } } }),
    who,
  )
  const p = r.receipt.prepared![0]!
  assert.equal(p.effect, 'destructive')
  assert.deepEqual(deleted, [])
  const done = await metered.prepared.commit({ executionId: r.executionId, prepared: p.id, hash: p.hash }, who)
  assert.equal(done.outcome, 'ok')
  assert.deepEqual(deleted, ['c2'])
})

test('a commit makes exactly the prepared call, once; a repeat runs nothing and answers what the first did', async () => {
  const { executor, metered, sent } = billingServer()
  const r = await executor.run(params(REMIND, { grant }), who)
  const [p1, p2] = r.receipt.prepared!
  const ask = (p: typeof p1) => metered.prepared.commit({ executionId: r.executionId, prepared: p!.id, hash: p!.hash }, who)

  const first = await ask(p1)
  assert.deepEqual([first.outcome, first.applied, first.replayed, first.tool], ['ok', 'yes', false, 'send_reminder'])
  assert.deepEqual(sent, ['inv-c1'], 'the other prepared call was not made')

  const repeat = await ask(p1)
  assert.equal(repeat.replayed, true)
  assert.equal(repeat.committedAt, first.committedAt)
  assert.deepEqual(repeat.result, first.result)
  assert.deepEqual(sent, ['inv-c1'])

  // Two commits sent together make one call.
  const both = await Promise.all([ask(p2), ask(p2)])
  assert.deepEqual(both.map((b) => b.replayed).sort(), [false, true])
  assert.deepEqual(sent, ['inv-c1', 'inv-c3'])
})

test('a commit is refused for a wrong hash, an unknown call, another caller, or a program that did not finish', async () => {
  const { executor, metered, sent } = billingServer()
  const r = await executor.run(params(REMIND, { grant }), who)
  const p = r.receipt.prepared![0]!
  const reason = (over: Record<string, string>, as = who) =>
    metered.prepared.commit({ executionId: r.executionId, prepared: p.id, hash: p.hash, ...over }, as).then(
      () => 'committed',
      (e: { reason: string }) => e.reason,
    )
  assert.equal(await reason({ hash: 'f'.repeat(64) }), 'hash_mismatch')
  assert.equal(await reason({ hash: r.receipt.prepared![1]!.hash }), 'hash_mismatch', 'the hash of another prepared call')
  assert.equal(await reason({ prepared: 'p9' }), 'unknown_prepared_call')
  assert.equal(await reason({}, { caller: 'somebody-else' }), 'unknown_execution')

  const failed = await executor.run(
    params(`export default async ({ tools }) => { await tools.prepare('send_reminder', { invoiceId: 'z' }); throw new Error('changed my mind') }`, { grant }),
    who,
  )
  assert.equal(failed.status, 'failed')
  const fp = failed.receipt.prepared![0]!
  await assert.rejects(metered.prepared.commit({ executionId: failed.executionId, prepared: fp.id, hash: fp.hash }, who), { reason: 'execution_not_completed' })
  assert.deepEqual(sent, [])
})

test('over the wire: run, read the prepared calls, commit one', async () => {
  const { newServer, sent } = billingServer()
  const handler = createMcpHandler(() => newServer(), { legacy: 'reject' })
  const transport = new StreamableHTTPClientTransport(new URL('http://billing.test/mcp'), {
    fetch: async (url, init) => handler.fetch(new Request(url as string | URL, init as RequestInit)),
  })
  const client = new Client({ name: 'test-host', version: '0.1.0' }, { capabilities: meteredExecutionCapability, versionNegotiation: { mode: 'auto' } })
  await client.connect(transport)

  const r = await runProgram(client, params(REMIND, { grant }))
  assert.equal(r.receipt.prepared!.length, 2)
  assert.deepEqual(sent, [])
  const done = await commitPrepared(client, r.executionId, r.receipt.prepared![1]!)
  assert.deepEqual([done.outcome, done.replayed], ['ok', false])
  assert.deepEqual(sent, ['inv-c3'])
  await assert.rejects(commitPrepared(client, r.executionId, { id: 'p1', hash: '0'.repeat(64) }), (e: { data?: { reason?: string } }) => e.data?.reason === 'hash_mismatch')
  assert.deepEqual(sent, ['inv-c3'])
})
