import assert from 'node:assert/strict';
import { loseReply } from '../delivery.mjs';
import { afterRestart } from '../restart.mjs';
import { matchOperation, routePurchase, saveObservation } from '../operation.mjs';
import { amount } from '../exchanges.mjs';
import { finish, lookup, proof, recovered, tag, unknown } from './evidence.mjs';

// Exercise the host's choice before the wallet is called. A refusal from
// the seller would be too late on a rail where the client already paid.
async function repricedRecovery(rig) {
  const host = { lookup: key => lookup(rig, key), sign: rig.authorize };
  const approve = offer => routePurchase({ offer, approvedTermsHash: offer.hash, unresolved: null }, host);
  const original = await rig.quote();
  const payment = await approve(original);
  const checkpoint = { operationKey: payment.operationKey, termsHash: original.hash };
  let dropped;
  const { revised, delta, observation, interrupted } = await afterRestart(checkpoint, {
    async send(saved) {
      assert.deepEqual(saved, checkpoint);
      dropped = (await loseReply(rig, payment.meta)).first;
      assert.deepEqual(rig.counts, { signatures: 1, executions: 1, submissions: 1 });
      assert.equal((await rig.confirmed()).length, 1);
    },
    async recover(saved) {
      assert.deepEqual(saved, checkpoint);
      const before = { ...rig.counts };
      rig.server.creditsPerCall = 3;
      const offer = await rig.quote();
      assert.equal(offer.terms.amount, '30000');
      assert.notEqual(offer.hash, saved.termsHash);
      assert.equal(offer.terms.tool, original.terms.tool);
      assert.equal(offer.terms.argumentsHash, original.terms.argumentsHash);

      const recover = () =>
        routePurchase({ unresolved: saved, offer, approvedTermsHash: saved.termsHash }, host);
      // Fail the seller's actual point read once. The retry uses the same
      // checkpoint and only sends get-outcome. Never synthesize a wire reply.
      const store = rig.store.mcpKeptAnswer;
      const read = store.findUnique;
      let interrupted;
      try {
        store.findUnique = async () => {
          throw Error('Simulated read failure');
        };
        const pending = await recover();
        unknown(pending);
        interrupted = saveObservation(pending);
        assert.deepEqual(interrupted, pending.observation);
        assert.equal(interrupted.exhausted, false);
        assert.deepEqual(rig.counts, before);
      } finally {
        store.findUnique = read;
      }
      const answer = await recover();
      const { observation } = answer;
      assert.equal(observation.exhausted, true);
      assert.deepEqual(observation.window, interrupted.window);
      // Only the test observer can compare the lost reply with the lookup.
      recovered(dropped, answer);
      const receipt = await proof(rig, { quote: original, ...payment }, { result: answer.savedResult });
      matchOperation(receipt, saved);
      assert.deepEqual(rig.counts, before);
      assert.equal((await rig.confirmed()).length, 1);
      assert.equal(await rig.balance(), '980000');
      const delta = {
        signatures: rig.counts.signatures - before.signatures,
        executions: rig.counts.executions - before.executions,
        submissions: rig.counts.submissions - before.submissions,
      };
      return { revised: offer, delta, observation, interrupted };
    },
  });

  // A separate approval after verified recovery must still work. This
  // control also rules out passing the test by disabling the signer.
  const second = await approve(revised);
  assert.notEqual(second.operationKey, checkpoint.operationKey);
  assert.notEqual(second.auth.nonce, payment.auth.nonce);
  const reply = await rig.call(second.meta);
  const next = await proof(rig, { quote: revised, ...second }, reply);
  assert.equal(next.amount, '30000');
  assert.equal(await rig.balance(), '950000');
  const report = await finish(rig, [2, 2, 2, 2, 50000n], {
    observed: 'Host held the original approval until recovery.',
    facts: [
      [
        '1  Approval A',
        amount(original.terms.amount) + ' · key ' + tag(checkpoint.operationKey) + ' · reply lost',
      ],
      ['2  Restart', 'Restored key + termsHash ' + tag(checkpoint.termsHash)],
      ['3  New offer', amount(revised.terms.amount) + ' · termsHash ' + tag(revised.hash)],
      ['4  Server scope', observation.source + ' · ' + observation.window.kind],
      ['Read failure', 'exhausted = ' + interrupted.exhausted + ' · unknown · keep key'],
      ['Retry same key', observation.checkedAt.slice(11, 23) + ' UTC · exhausted = true · same receipt'],
      [
        'Recovery only',
        `+${delta.signatures} signatures  +${delta.executions} runs  +${delta.submissions} transfers`,
      ],
      ['5  Approval B', 'Separate purchase · fresh key ' + tag(second.operationKey)],
      ['A + B totals', '0.02 + 0.03 USDC · recovery cost 0.00 USDC'],
    ],
    action: 'A fresh key alone cannot authorize a second payment.',
  });
  return { ...report, recoveryDelta: delta, observation, interrupted };
}

/** @type {import('./evidence.mjs').Scenario} */
export const repriced = {
  name: '9d · Reprice after restart',
  expected: 'A new offer cannot authorize a second payment.',
  options: { signatureLimit: 2 },
  run: repricedRecovery,
};
