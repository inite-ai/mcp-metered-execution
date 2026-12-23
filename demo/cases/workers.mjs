import assert from 'node:assert/strict';
import { initialize, readState, complete } from '../held-store.mjs';
import { finish, proof, statement, tag } from './evidence.mjs';
import { exercise, approval, sign } from './worker-host.mjs';
import { interrupted } from './worker-crash.mjs';
import { staleClaim } from './stale-claim.mjs';
import { authority } from './worker-access.mjs';

function concurrent({ name, expected, shared, limit, count, size = 2 }) {
  return {
    name,
    expected,
    options: { signatureLimit: count, sharedCap: limit },
    async run(rig) {
      return exercise(async (dir, start) => {
        const quote = await rig.quote();
        const agents = [
          rig.delegation.identity,
          ...Array.from({ length: size - 1 }, () => rig.delegation.grantAgent()),
        ];
        const actors = agents.map(agent => agent.agentDid);
        assert.equal(new Set(actors).size, size);
        assert.ok(agents.every(agent => agent.ownerDid === agents[0].ownerDid));
        const jobs = shared ? [approval(quote, actors)] : actors.map(actor => approval(quote, [actor]));
        initialize(dir, { jobs, spent: '0', limit });
        const clients = actors.map((actor, i) => start(actor, shared ? 0 : i));
        const ready = await Promise.all(clients.map(client => client.ready));
        assert.deepEqual(
          ready.map(row => row.ready),
          Array(size).fill('held'),
        );
        const decisions = await Promise.all(clients.map(client => client.go()));
        assert.equal(new Set(decisions.map(row => row.pid)).size, size);
        assert.equal(decisions.filter(row => row.send).length, count);
        const keys = readState(dir)
          .jobs.filter(job => job.status === 'pending')
          .map(job => job.operationKey);
        assert.equal(new Set(keys).size, count);
        if (shared) assert.ok(decisions.every(row => row.job.operationKey === keys[0]));
        for (const [i, decision] of decisions.entries()) {
          if (!decision.send) continue;
          const index = shared ? 0 : i;
          const payment = await sign(rig, dir, { index, identity: agents[i], quote, decision });
          const reply = await clients[i].submit(rig, payment);
          await proof(rig, { quote, ...payment }, reply);
          complete(dir, {
            index,
            operationKey: payment.operationKey,
            receipt: statement(reply).receipt.signature,
          });
        }
        const final = readState(dir).jobs;
        assert.equal(final.filter(row => row.status === 'sent').length, count);
        assert.equal(final.filter(row => row.status === 'held').length, jobs.length - count);
        if (size > 2) {
          const winner = decisions.findIndex(row => row.send);
          return finish(rig, [1, 1, 1, 1], {
            observed: size + ' processes read held before the start signal.',
            facts: [
              ['User budget', '0.05 USDC · enough for two lookups'],
              ['Approval', 'One lookup at 0.02 USDC · ' + size + ' permitted agents'],
              ['Winner', 'Agent ' + (winner + 1) + ' reserved ' + tag(keys[0]) + ' before signing'],
              ['Other agents', size - 1 + ' saw the same key · 0 extra signing requests'],
              ['Seller', 'One invocation · one verified receipt'],
            ],
            action: 'Claim the task and reserve its fee in one commit.',
          });
        }
        return finish(rig, [count, count, count, count], {
          observed: shared
            ? 'Two workers read the same held instruction.'
            : 'Two approved lookups compete for one budget.',
          facts: [
            ['User wallet', tag(rig.account.address) + ' · same payer for both agents'],
            ['User account', tag(agents[0].ownerDid) + ' · two separate agent grants'],
            [
              'Owner approved',
              shared
                ? 'One lookup · either agent may finish'
                : 'Two lookups · one per agent · 0.02 USDC each',
            ],
            ['Wallet cap', Number(limit) / 1e6 + ' USDC · includes pending payments'],
            [
              'Before signing',
              keys.map(tag).join(' + ') + ' · saved operationKey' + (count === 2 ? 's' : ''),
            ],
            ...decisions.map(
              (row, i) =>
                /** @type {import("./evidence.mjs").Fact} */ ([
                  'Agent ' + (i ? 'B' : 'A') + ' · ' + actors[i].slice(-8),
                  row.send
                    ? 'Won reservation → signed → paid 0.02 USDC'
                    : shared
                      ? 'Same key → no second signature'
                      : 'Held → remaining cap below 0.02 USDC',
                ]),
            ),
          ],
          action: shared
            ? 'Claim one instruction once across both agents.'
            : 'Count all reservations against the user wallet.',
        });
      });
    },
  };
}

/** @type {Array<[string, import("./evidence.mjs").Scenario]>} */
export const workers = [
  [
    'race',
    concurrent({
      name: 'One task, two agents',
      expected: 'Both agents may act. Only one may sign.',
      shared: true,
      limit: '50000',
      count: 1,
    }),
  ],
  ['signed', interrupted('signed')],
  ['settled', interrupted('settled')],
  [
    'group',
    concurrent({
      name: 'User wallet, tight cap',
      expected: 'Two agents share 0.03 USDC. Only one can spend.',
      shared: false,
      limit: '30000',
      count: 1,
    }),
  ],
  [
    'funded',
    concurrent({
      name: 'User wallet, sufficient cap',
      expected: 'Two approved purchases must retain distinct keys.',
      shared: false,
      limit: '50000',
      count: 2,
    }),
  ],
  [
    'eight',
    concurrent({
      name: 'Eight agents, one instruction',
      expected: 'Only one worker may request a signature.',
      shared: true,
      limit: '50000',
      count: 1,
      size: 8,
    }),
  ],
  ['claim', interrupted('claim')],
  ['tool', interrupted('tool')],
  ['authority', authority],
  ['stale', staleClaim],
];
