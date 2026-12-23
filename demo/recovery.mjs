import assert from 'node:assert/strict';
import { loseReply } from './delivery.mjs';
import { afterRestart } from './restart.mjs';
import { checkObservation, lookupParams, matchOperation, outcomeMethod } from './operation.mjs';
import { paid } from './protocol.mjs';
import { verify } from '../verify/paid-call.mjs';

// A checkpoint identifies a purchase. It cannot submit a payment. Only the
// test observer retains the original exchange for comparison and step 13.
export async function recoverOperation(rig, { authorization, offer }) {
  const checkpoint = { operationKey: authorization.operationKey, termsHash: offer.hash };
  /** @type {Awaited<ReturnType<typeof loseReply>>} */
  let execution;
  let savedBy, balance;
  const lookup = await afterRestart(checkpoint, {
    async send(saved, pid) {
      assert.deepEqual(saved, checkpoint);
      savedBy = pid;
      execution = await loseReply(rig, authorization.meta);
      balance = await rig.balance();
    },
    async recover(saved, restoredBy) {
      const query = rig.rpc(outcomeMethod, lookupParams(saved.operationKey));
      const reply = await rig.dispatch(query);
      assert.equal(reply.id, query.id);
      assert.equal(await rig.balance(), balance, 'Lookup changed the buyer balance');
      checkObservation(reply.result, saved.operationKey);
      const { outcome, answer, savedResult, receipt } = reply.result;
      assert.equal(outcome, 'occurred', 'Outcome unknown. Reconcile before paying again.');
      assert.equal(answer, 'available');
      assert.equal(receipt, savedResult._meta[paid].receipt.signature);
      const verified = await verify({
        did: rig.did,
        offer: offer.offer,
        terms: offer.terms,
        arguments: offer.request.params.arguments,
        receipt,
        result: savedResult,
      });
      assert.ok(verified.ok, 'Recovered receipt or result failed verification');
      matchOperation(verified.receipt, saved);
      return { query, reply, checkpoint: saved, savedBy, restoredBy };
    },
  });
  return { ...execution, lookup };
}
