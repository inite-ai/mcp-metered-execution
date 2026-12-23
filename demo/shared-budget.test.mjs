import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRig } from './billing.mjs';
import { prepareBilling } from './runtime.mjs';

// Exercise Billing directly, without the host's local claim guard. Even a
// separate host with no checkpoint must respect the existing reservation.
test('Billing refuses a second agent before signing, even when the host has no local budget', async t => {
  const rig = await createRig(prepareBilling(), { sharedCap: '30000' });
  t.after(() => rig.ledger.close());
  const quote = await rig.quote();
  const first = await rig.authorize(quote);
  const identity = rig.delegation.grantAgent();
  await assert.rejects(rig.authorize(quote, { identity, operationKey: first.operationKey }), {
    reason: 'operation_conflict',
  });
  await assert.rejects(rig.authorize(quote, { identity }), { reason: 'over_wallet_daily_limit' });
  assert.deepEqual(rig.counts, { signatures: 1, executions: 0, submissions: 0 });
});
