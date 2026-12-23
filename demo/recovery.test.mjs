import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkObservation, routePurchase, saveObservation } from './operation.mjs';
import { repeatLookup } from './cases/held.mjs';
import { modelCase } from './model.mjs';
import { session } from './session.mjs';

test('a completed current-record lookup cannot establish absence beyond this key', () => {
  const observation = {
    source: 'retained-paid-calls',
    window: { kind: 'current-record', operationKey: 'original' },
    checkedAt: new Date().toISOString(),
    exhausted: true,
  };
  const result = { outcome: 'unknown', observation };
  assert.equal(checkObservation(result, 'original'), observation);
  assert.throws(() => checkObservation(result, 'another'), /scope/);
  assert.throws(() => checkObservation({ ...result, outcome: 'none' }, 'original'), /outcome/);
  assert.throws(() => checkObservation({ outcome: 'unknown' }, 'original'), /scope/);
  assert.throws(
    () =>
      checkObservation(
        { outcome: 'occurred', observation: { ...observation, exhausted: false } },
        'original',
      ),
    /outcome/,
  );
});

test('the second process looks up one operation without resending the payment', async () => {
  const { recovery: r } = await modelCase(12);
  assert.notEqual(r.savedBy, r.restoredBy);
  assert.deepEqual(Object.keys(r.request).sort(), ['operationKey', 'termsHash']);
  assert.equal(r.recovered.receipt.operationKey, r.request.operationKey);
  assert.ok(r.originalCall && r.lookupRequest);
  assert.ok('resultHash' in r.dropped.receipt);
  assert.deepEqual(r.originalCall.params._meta['ai.inite/paid-calls'], r.request);
  assert.equal(r.originalCall.params._meta['io.github.kingyewchoo/call-outcome'], undefined);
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
  assert.ok(r.recovered.savedResult);
  assert.ok(!Object.hasOwn(r.expired, 'savedResult'));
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

test('9d holds a pending intent across new offers and failed lookups, before signing', async () => {
  const unresolved = { operationKey: 'original', termsHash: 'A' };
  const calls = [];
  const host = {
    lookup: async key => {
      calls.push(key);
      return { outcome: 'unknown' };
    },
    sign: async offer => assert.fail('Unapproved signature for ' + offer.hash),
  };
  for (const hash of ['A', 'B']) {
    const offer = { hash };
    const result = await routePurchase({ unresolved, offer, approvedTermsHash: hash }, host);
    assert.deepEqual(result, { outcome: 'unknown' });
  }
  assert.deepEqual(calls, ['original', 'original']);
  const revised = { unresolved, offer: { hash: 'B' }, approvedTermsHash: 'A' };
  await assert.rejects(
    routePurchase(revised, {
      ...host,
      lookup: async () => {
        throw Error('timeout');
      },
    }),
    /timeout/,
  );
  await assert.rejects(routePurchase({ ...revised, unresolved: null }, host), /Fresh approval/);
});

test('scope requires an enforced close and an exhaustive history covering that close', async () => {
  const { coverageCase } = await import('./cases/scope.mjs');
  const { observations, problem } = await coverageCase();
  const { open, stale, late, partial, final } = observations;
  assert.equal(open.exhausted, true);
  assert.equal(open.closedAt, null);
  assert.equal(open.outcome, 'unknown');
  assert.ok(stale.window.through < stale.closedAt);
  assert.equal(stale.outcome, 'unknown');
  assert.equal(late.outcome, 'occurred');
  assert.equal(partial.exhausted, false);
  assert.equal(partial.outcome, 'unknown');
  assert.ok(final.exhausted && final.window.through >= final.closedAt);
  assert.equal(final.outcome, 'none');
  assert.equal(problem.status, 503);
  assert.equal(problem.outcome, undefined);
  const app = session();
  await app.execute('/run scope');
  const text = app.screen(79);
  assert.match(text, /application\/problem\+json/);
  assert.match(text, /closed at 1 → none/);
  assert.ok(text.split('\n').length <= 20);
});

// Model only the already verified reply here. Case 52 additionally checks
// the receipt against the actual local seller and counts wallet calls.
function heldFixture() {
  const checkpoint = { operationKey: 'original', termsHash: 'approved', receipt: 'verified', spent: '20000' };
  const reply = {
    outcome: 'occurred',
    receipt: checkpoint.receipt,
    observation: {
      source: 'retained-paid-calls',
      window: { kind: 'current-record', operationKey: checkpoint.operationKey },
      checkedAt: new Date().toISOString(),
      exhausted: true,
    },
  };
  return { checkpoint, reply, send: async () => assert.fail('Unexpected payment') };
}

test('one ambiguous instruction stays visible across three deliveries and two restarts', async () => {
  const final = await repeatLookup(heldFixture(), {
    evidence: { source: 'nobody', intent: 'unknown' },
    expected: 'held',
    limit: '50000',
  });
  assert.equal(final.status, 'held');
  assert.equal(final.sends, 0);
});

test('the replacement worker preserves who identified a repeat and never upgrades a model guess', async () => {
  const fixture = heldFixture();
  for (const source of ['model', 'application', 'user']) {
    const evidence = { source, intent: 'retry' };
    const expected = source === 'model' ? 'held' : 'duplicate';
    const final = await repeatLookup(fixture, { evidence, expected, limit: '50000' });
    assert.deepEqual(final.evidence, evidence);
    assert.equal(final.duplicateOf, expected === 'held' ? undefined : fixture.checkpoint.operationKey);
  }
});

test('the persisted range survives an interrupted read without inference or widening', async () => {
  const { windowCase } = await import('./cases/window.mjs');
  const { observations } = await windowCase();
  const original = { source: 'operations-ledger', window: { from: 0, through: 2 }, exhausted: false };
  assert.deepEqual(observations.interrupted, original);
  assert.deepEqual(observations.complete, { ...original, exhausted: true });
  const reply = { observation: structuredClone(original) };
  const saved = saveObservation(reply);
  reply.observation.window.through++;
  reply.observation.exhausted = true;
  assert.deepEqual(saved, original);
  assert.equal(saveObservation({}), undefined);
  const { window, ...noRange } = original;
  assert.deepEqual(saveObservation({ observation: noRange }), noRange);
  for (const altered of [
    noRange,
    { ...original, exhausted: true },
    { ...original, window: { ...window, through: 3 } },
  ]) {
    assert.notDeepEqual(observations.interrupted, altered);
  }
});
