import assert from 'node:assert/strict';
import { routePurchase, saveObservation } from '../operation.mjs';

// Model a seller reporting log positions. Billing's point lookup in 9d
// uses a different window shape and never invents positions for its caller.
function readLedger(through, exhausted) {
  const ledger = [null, null, null, { operationKey: 'K', answer: 'invoice result' }];
  const found = ledger.slice(0, through + 1).find(row => row?.operationKey === 'K');
  return {
    outcome: found ? 'occurred' : 'unknown',
    answer: found?.answer,
    observation: { source: 'operations-ledger', window: { from: 0, through }, exhausted },
  };
}

// Compare the payer's decision for two readings of the same range.
// Only the observation changes. Neither reply authorizes a payment.
async function attempts(reply) {
  const original = { operationKey: 'K', termsHash: 'approved' };
  const observed = saveObservation(reply);
  const keys = [];
  for (const requestedKey of ['K', 'fresh']) {
    const attempt = { hash: original.termsHash, operationKey: requestedKey };
    const answer = await routePurchase(
      { unresolved: original, offer: attempt, approvedTermsHash: original.termsHash },
      {
        sign: offer => assert.fail('Unexpected signature for ' + offer.operationKey),
        lookup: key => {
          keys.push(key);
          return reply;
        },
      },
    );
    assert.equal(answer.outcome, 'unknown');
    assert.equal(answer.answer, undefined);
  }
  assert.deepEqual(keys, ['K', 'K']);
  assert.deepEqual(observed, reply.observation);
  return observed;
}

export async function windowCase() {
  const interrupted = await attempts(readLedger(2, false));
  const complete = await attempts(readLedger(2, true));
  const found = readLedger(3, true);
  assert.equal(found.outcome, 'occurred');
  assert.equal(found.answer, 'invoice result');
  const line = row => '0–' + row.window.through + ' · exhausted=' + row.exhausted + ' → unknown';
  return {
    observed: 'The original answer is at position 3.',
    observations: { interrupted, complete },
    facts: [
      ['Source', 'operations-ledger · simulated positions'],
      ['Interrupted', line(interrupted)],
      ['Complete prefix', line(complete)],
      ['Retry K', 'Lookup K only · payment held'],
      ['Try a fresh key', 'Same approval → lookup K only · payment held'],
      ['While unknown', '0 new signatures · 0 paid sends'],
      ['Later read', '0–3 → occurred · original answer found'],
    ],
    action: 'Keep the reported range. Hold every unknown.',
  };
}
