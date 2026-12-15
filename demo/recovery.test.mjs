import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelCase } from './model.mjs';
import { session } from './session.mjs';

test('the second process looks up one operation without resending the payment', async () => {
  const { recovery: r } = await modelCase(12);
  assert.notEqual(r.savedBy, r.restoredBy);
  assert.deepEqual(Object.keys(r.request).sort(), ['operationKey', 'termsHash']);
  assert.equal(r.recovered.receipt.operationKey, r.request.operationKey);
  assert.ok(r.originalCall && r.lookupRequest);
  assert.ok('resultHash' in r.dropped.receipt);
  assert.equal(
    r.originalCall.params._meta['io.github.kingyewchoo/call-outcome'].operationKey,
    r.request.operationKey,
  );
  assert.equal(r.duplicateReason, 'challenge_used');
  for (const message of [r.lookupRequest, r.lastRequest]) {
    assert.equal(message.method, 'io.github.kingyewchoo/get-outcome');
    assert.equal(message.params.operationKey, r.request.operationKey);
    assert.deepEqual(Object.keys(message.params).sort(), ['_meta', 'operationKey']);
    assert.doesNotMatch(JSON.stringify(message), /credential|payment|signature/i);
  }
  assert.notEqual(r.lookupRequest.id, r.lastRequest.id);
  assert.equal(r.recovered.answer, 'available');
  assert.equal(r.expired.answer, 'unavailable');
  assert.ok(!Object.hasOwn(r.expired, 'result'));
  assert.equal(r.expired.receipt.resultHash, r.dropped.receipt.resultHash);
  assert.equal(r.recovered.signature, r.expired.signature);
  assert.deepEqual(r.final, { payments: 1, executions: 1 });
});

test('recovery selects the saved step without starting a new purchase', async () => {
  let purchases = 0;
  const app = session({
    run: async () => {
      purchases++;
      return { steps: [{ name: 'session' }, { name: 'recover' }] };
    },
  });
  await assert.rejects(app.execute('/recovery'), /Run .*demo first/);
  await app.execute('/demo');
  await app.execute('/recovery');
  assert.equal(app.outline.index, 1);
  assert.equal(purchases, 1);
});
