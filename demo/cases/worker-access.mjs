import assert from 'node:assert/strict';
import { exercise, approval, sign, validateAnswer } from './worker-host.mjs';
import { initialize, claim, allowContinuation, complete, readOutcome } from '../held-store.mjs';
import { finish, lookup, proof, statement, tag, unknown } from './evidence.mjs';

export const authority = {
  name: 'Shared payer, private result',
  expected: 'Spending access alone cannot reveal the answer.',
  async run(rig) {
    return exercise(async (dir, start) => {
      const quote = await rig.quote();
      const identity = rig.delegation.identity;
      const second = rig.delegation.grantAgent();
      assert.deepEqual(rig.delegation.enter(identity), rig.delegation.enter(second));
      initialize(dir, { jobs: [approval(quote, [identity.agentDid])], spent: '0', limit: '50000' });
      const client = start(identity.agentDid, 0);
      await client.ready;
      const decision = await client.go();
      const payment = await sign(rig, dir, { index: 0, identity, quote, decision });
      const scope = { actor: second.agentDid, index: 0 };
      let lookups = 0;
      const read = () =>
        readOutcome(dir, scope, key => {
          lookups++;
          return lookup(rig, key);
        });
      function denied() {
        assert.throws(() => claim(dir, { ...scope, phase: 'resume' }), /not delegated/);
        assert.throws(read, /not delegated/);
        assert.equal(lookups, 0);
      }
      // A separate buyer account can send a lookup. Billing must withhold
      // the result even if the caller knows the exact purchase key.
      let sellerLookups = 0;
      async function checkBoundaries() {
        denied();
        const other = await lookup(rig.otherBuyer, payment.operationKey);
        sellerLookups++;
        unknown(other);
      }
      await checkBoundaries();
      const response = await client.submit(rig, payment);
      await proof(rig, { quote, ...payment }, response);
      const receipt = statement(response).receipt.signature;
      const { operationKey } = payment;
      complete(dir, { index: 0, operationKey, receipt });
      await checkBoundaries();
      const deniedHostLookups = lookups;
      allowContinuation(dir, { ...scope, operationKey });
      assert.equal(claim(dir, { ...scope, phase: 'resume' }), false);
      const answer = await read();
      await validateAnswer(rig, quote, decision.job, answer);
      assert.equal(answer.receipt, receipt);
      assert.equal(lookups, 1);
      const report = await finish(rig, [1, 1, 1, 1], {
        observed: 'Both layers withheld the answer and receipt.',
        facts: [
          ['Agent A', tag(operationKey) + ' · one paid call · two wallet grants'],
          ['Host · agent B', 'Claim and read denied before seller lookup'],
          ['Pending / settled', '0 / 0 lookups · no result disclosed'],
          ['Seller · other user', 'Same key · separate buyer account'],
          ['Pending / settled', '1 / 1 lookups → unknown · no answer or receipt'],
          ['Owner → B', 'Explicit continuation grant for ' + tag(operationKey)],
          ['B · authorized', '1 lookup · original result and receipt verified'],
        ],
        action: 'Check task authority before fetching the result.',
      });
      return {
        ...report,
        access: { deniedHostLookups, otherBuyerLookups: sellerLookups, authorizedLookups: lookups },
      };
    });
  },
};
