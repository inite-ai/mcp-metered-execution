import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { verify, canonicalResult, resultHash } from '../verify/paid-call.mjs';
import { paid, outcomeExtension } from './protocol.mjs';

// A public fingerprint for side-by-side comparison. Replay verification
// still compares the complete signed receipt byte for byte.
export const receiptHash = jws => createHash('sha256').update(jws).digest('hex');

// Recheck the buyer's export, including the receipt obtained on retry.
// Only a local Anvil run has an RPC that can attest to this transaction.
export async function verifyRecovery(bundle, { rpc, tx, balance, counts }) {
  const { checks, offer, receipt } = await verify(bundle, { rpc });
  const passed = [];
  for (const check of checks) {
    if (!rpc && check.name === 'chain') continue;
    if (check.ok !== true) throw Error('Recovered purchase failed at ' + check.name);
    passed.push(check.name);
  }
  assert.equal(passed.length, rpc ? 8 : 7);
  const statement = bundle.result._meta[paid];
  assert.equal(statement.replayed, true);
  assert.equal(statement.receipt.signature, bundle.receipt);
  assert.equal(statement.charged.amount, receipt.amount);
  assert.equal(receipt.amount, offer.amount);
  assert.equal(receipt.transaction, tx);
  assert.equal(statement.settlement.transaction, tx);
  // FSIG #22. Compare a copy with the lookup marker inserted in the wrong place.
  // The signed result stays untouched in the export.
  const misplaced = structuredClone(bundle.result);
  misplaced._meta[outcomeExtension] = { outcome: 'occurred' };
  const misplacedHash = resultHash(misplaced);
  assert.notEqual(misplacedHash, receipt.resultHash);
  const hashInput = canonicalResult(bundle.result);
  const keptMeta = Object.keys(JSON.parse(hashInput)._meta ?? {});
  assert.deepEqual(keptMeta, ['io.modelcontextprotocol/serverInfo']);
  assert.deepEqual(counts, { signatures: 1, executions: 1, submissions: 1 });
  return {
    tool: bundle.terms.tool,
    args: bundle.arguments,
    amount: receipt.amount,
    payer: receipt.payer,
    output: bundle.result.content[0].text,
    tx,
    resultHash: receipt.resultHash,
    hashInput,
    keptMeta,
    misplacedHash,
    receiptHash: receiptHash(bundle.receipt),
    balance,
    counts: { ...counts },
    checks: passed,
    chainVerified: passed.includes('chain'),
    nonce: receipt.nonce,
    hash: receipt.termsHash,
  };
}
