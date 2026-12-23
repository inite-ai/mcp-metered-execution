import assert from 'node:assert/strict';
import { initialize, readState, complete } from '../held-store.mjs';
import { exercise, approval, sign } from './worker-host.mjs';
import { finish, proof, statement, tag } from './evidence.mjs';

const control = new URL('./stale-worker.mjs', import.meta.url);
const limit = '50000';

/** @type {import('./evidence.mjs').Scenario} */
export const staleClaim = {
  name: 'Negative control: stale claim',
  expected: 'Reproduce two charges for one approval.',
  options: { signatureLimit: 2, sharedCap: limit },
  async run(rig) {
    return exercise(async (dir, start) => {
      const quote = await rig.quote();
      const agents = [rig.delegation.identity, rig.delegation.grantAgent()];
      const instruction = approval(
        quote,
        agents.map(agent => agent.agentDid),
      );
      initialize(dir, { instruction, jobs: [], spent: '0', limit });
      const clients = agents.map(agent => start(agent.agentDid, 0));
      const ready = await Promise.all(clients.map(client => client.ready));
      assert.deepEqual(ready, [{ ready: 'held' }, { ready: 'held' }]);
      const decisions = await Promise.all(clients.map(client => client.go()));
      assert.equal(new Set(decisions.map(row => row.pid)).size, 2);
      const { jobs } = readState(dir);
      assert.equal(jobs.length, 2);
      assert.equal(rig.counts.signatures, 0);
      const keys = jobs.map(job => job.operationKey);
      assert.equal(new Set(keys).size, 2);
      for (const [i, decision] of decisions.entries()) {
        const { index } = decision;
        const payment = await sign(rig, dir, { index, identity: agents[i], quote, decision });
        const reply = await clients[i].submit(rig, payment);
        await proof(rig, { quote, ...payment }, reply);
        assert.ok(
          complete(dir, {
            index,
            operationKey: payment.operationKey,
            receipt: statement(reply).receipt.signature,
          }),
        );
      }
      assert.equal(new Set(readState(dir).jobs.map(job => job.receipt)).size, 2);
      const report = await finish(rig, [2, 2, 2, 2], {
        observed: 'Duplicate reproduced in the test host.',
        facts: [
          ['User approved', 'ONE lookup · 0.02 USDC · cap 0.05 USDC'],
          ['Before the race', 'Both workers saw the same task as held'],
          ['Missing check', 'Neither rechecked ownership at commit'],
          ['Before signing', keys.map(tag).join(' + ') + ' · both keys saved'],
          ['Seller', 'Two different keys → two valid purchases'],
          ['Actual cost', '0.04 USDC · twice the approved fee'],
          ['Compare /run race', 'Same budget · atomic claim · one payment'],
        ],
        action: 'Check for a prior claim inside the reservation.',
      });
      return { ...report, negativeControl: true };
    }, control);
  },
};
