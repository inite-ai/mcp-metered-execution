import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verify } from '../verify/paid-call.mjs';

function fixture(file) {
  return JSON.parse(readFileSync(new URL('../verify/fixtures/' + file, import.meta.url), 'utf8'));
}

// The simulator cannot supply real chain evidence. Check a separate Base
// purchase using the verifier's RPC path and recorded responses. This tests
// consistency with the snapshot without claiming a fresh network lookup.
export async function evidence(
  bundle = fixture('base-mainnet-call.json'),
  chain = fixture('base-mainnet-call-chain.json'),
) {
  const snapshot = async (_url, request) => {
    const { method, params } = JSON.parse(request.body);
    if (params[0] !== chain.transaction) throw Error('No snapshot for this transaction');
    const result = { eth_getTransactionReceipt: chain.receipt, eth_getTransactionByHash: chain.tx }[method];
    if (!result) throw Error('No snapshot for ' + method);
    return { json: async () => ({ result }) };
  };
  const { checks, offer, receipt } = await verify(bundle, { rpc: 'snapshot', snapshotBlock: chain.block, fetch: snapshot });
  for (const check of checks) {
    if (check.ok !== true) throw Error('Base verification failed at ' + check.name);
  }
  assert.equal(checks.length, 8);
  assert.ok(bundle.arguments, 'Missing original arguments');
  assert.equal(offer.network, 'eip155:8453');
  assert.equal(offer.payTo.toLowerCase(), bundle.terms.payee.toLowerCase());
  assert.equal(offer.amount, receipt.amount);
  assert.equal(bundle.result._meta['ai.inite/paid-calls'].receipt.signature, bundle.receipt);
  assert.equal(chain.transaction, receipt.transaction);

  // Change one field per copy. A different city or payee must break the
  // signed terms, while a different forecast must break the result hash.
  // An unrelated failure would give false confidence in those checks.
  const rejected = [];
  /** @type {Array<[field: string, check: string, change: (copy: typeof bundle) => void]>} */
  const controls = [
    [
      'city',
      'terms',
      b => {
        b.arguments.city = 'Porto';
      },
    ],
    [
      'payee',
      'terms',
      b => {
        b.terms.payee = '0x' + '00'.repeat(20);
      },
    ],
    [
      'answer',
      'answer',
      b => {
        b.result.content[0].text = 'rain';
      },
    ],
  ];
  for (const [field, check, change] of controls) {
    const altered = structuredClone(bundle);
    change(altered);
    const trial = await verify(altered);
    assert.equal(trial.checks.find(c => c.name === check)?.ok, false, 'Accepted changed ' + field);
    rejected.push(field);
  }
  return {
    source: 'Base mainnet snapshot',
    observation: checks.find(c => c.name === 'chain'),
    did: bundle.did.id,
    block: chain.block,
    tool: bundle.terms.tool,
    args: bundle.arguments,
    amount: receipt.amount,
    payee: offer.payTo,
    tx: receipt.transaction,
    resultHash: receipt.resultHash,
    checks: checks.map(c => c.name),
    rejected,
  };
}
