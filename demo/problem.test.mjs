import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { paid } from './protocol.mjs';
import { describeRefusal, isHttpProblem, unavailableResponse } from './problem.mjs';
import { crossCheck } from './independent.mjs';
import { billingFetch, requestJournal } from './requests.mjs';

test('the journal recognizes HTTP Problem Details without consuming the SDK response', async t => {
  const response = unavailableResponse();
  response.headers.set('Content-Type', 'Application/Problem+JSON; charset=utf-8');
  t.mock.method(globalThis, 'fetch', async () => response);
  const journal = requestJournal({ paint: (_, value) => value, refresh: undefined });
  const received = await journal.run(() =>
    billingFetch('https://billing.example/mcp/wallet', {
      method: 'POST',
      body: JSON.stringify({ id: 1, method: 'tools/call', params: { name: 'wallet' } }),
    }),
  );
  assert.equal(received, response);
  assert.match(journal.details(0), /HTTP 503 · RFC 9457 problem · no tool outcome/);
  assert.doesNotMatch(journal.details(0), /The ledger could not be queried/);
  assert.equal(response.bodyUsed, false);
  assert.equal((await response.json()).status, 503);
  assert.equal(isHttpProblem(Response.json({}, { status: 503 })), false);
  assert.equal(isHttpProblem(Response.json({}, { headers: response.headers })), false);
});

test('only a fresh payment refusal can carry the optional seller diagnostic', () => {
  const refusal = {
    resultType: 'complete',
    isError: true,
    structuredContent: {},
    _meta: { [paid]: { reason: 'payment_required' } },
  };
  const described = describeRefusal(refusal);
  assert.equal(described.structuredContent.problem.title, 'Payment required');
  assert.deepEqual(refusal.structuredContent, {});
  assert.equal(describeRefusal(described), described);
  for (const other of [
    { isError: false },
    { _meta: {} },
    { resultType: 'input_required' },
    { _meta: { ...refusal._meta, 'x402/payment-response': {} } },
    ...[{ receipt: {} }, { replayed: true }, { charged: {} }, { reason: 'over_max' }].map(entry => ({
      _meta: { [paid]: { ...refusal._meta[paid], ...entry } },
    })),
  ]) {
    const result = { ...refusal, ...other };
    assert.equal(describeRefusal(result), result);
  }
});

test('an HTTP problem from one RPC leaves the other observation intact and the pair incomplete', async () => {
  const saved = JSON.parse(
    readFileSync(new URL('../verify/fixtures/base-mainnet-call-chain.json', import.meta.url), 'utf8'),
  );
  const { transaction: hash, block } = saved;
  const blockHash = '0x' + 'ab'.repeat(32);
  const replies = {
    eth_chainId: '0x2105',
    eth_blockNumber: '0x' + (block + 5).toString(16),
    eth_getTransactionByHash: { ...saved.tx, hash, blockHash },
    eth_getTransactionReceipt: {
      ...saved.receipt,
      transactionHash: hash,
      blockHash,
      blockNumber: '0x' + block.toString(16),
    },
    eth_getBlockByNumber: { hash: blockHash, timestamp: '0x6b195bb4', transactions: [hash] },
  };
  const report = await crossCheck(undefined, true, async (url, init) => {
    if (new URL(String(url)).hostname === 'base-rpc.publicnode.com') return unavailableResponse();
    return Response.json({ result: replies[JSON.parse(String(init.body)).method] });
  });
  assert.equal(report.ok, false);
  assert.deepEqual(
    report.observations.map(row => row.status),
    ['confirmed', 'unavailable'],
  );
  assert.equal(report.observations[0].confirmations, 6);
  assert.equal(report.observations[1].exhausted, false);
});
