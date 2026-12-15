// Optional network integration test. The submitting transport is loopback.
import { runWorker } from './purchase.mjs';
import assert from 'node:assert/strict';
const { steps } = await runWorker('fork', undefined);
const {
  session: wallet,
  reject: refusal,
  settle: settlement,
  recover: retry,
  nonce: mismatch,
  toolSwap: swap,
  replayAfterReprice: afterPrice,
  reprice: quote,
  verify: proof,
} = Object.fromEntries(steps.map(step => [step.name, step]));
assert.equal(wallet.balance, refusal.balance);
assert.equal(settlement.balance, '980000');
assert.equal(retry.balance, settlement.balance);
assert.equal(retry.tx, settlement.confirmation.tx);
assert.equal(retry.counts.submissions, 1);
assert.equal(retry.wire[0][1].params.operationKey, afterPrice.operationKey);
assert.notEqual(retry.savedBy, retry.restoredBy);
assert.doesNotMatch(JSON.stringify(retry.wire[0][1]), /payment|signature|nonce/);
assert.ok(
  retry.rpcId < mismatch.rpcId &&
    mismatch.rpcId < swap.quoteId &&
    swap.quoteId < swap.rpcId &&
    swap.rpcId < quote.rpcId &&
    quote.rpcId < afterPrice.rpcId,
);
assert.equal(mismatch.reason, 'invalid_payment');
assert.equal(mismatch.nonce, retry.nonce);
assert.notEqual(mismatch.nonce, mismatch.required);
assert.deepEqual(mismatch.counts, retry.counts);
assert.equal(mismatch.balance, retry.balance);
assert.equal(swap.amount, swap.alternateAmount);
assert.equal(swap.operationKey, retry.operationKey);
assert.notEqual(swap.stored, swap.attempted);
assert.equal(swap.reason, 'invalid_payment');
assert.equal(swap.balance, retry.balance);
assert.deepEqual(swap.counts, retry.counts);
assert.deepEqual(afterPrice.counts, retry.counts);
assert.equal(afterPrice.balance, retry.balance);
assert.equal(afterPrice.tx, retry.tx);
assert.deepEqual(afterPrice.wire[1][1].result, retry.wire[1][1].result.savedResult);
assert.equal(proof.chainVerified, true);
assert.ok(proof.checks.includes('chain'));
assert.equal(proof.tx, retry.tx);
assert.equal(proof.resultHash, retry.resultHash);
assert.equal(settlement.timeout, 'ETIMEDOUT');
console.log(JSON.stringify({ ...settlement.confirmation, checks: proof.checks }));
