import assert from 'node:assert/strict';
import { exercise, approval, sign, validateAnswer } from './worker-host.mjs';
import { initialize, readState, complete, readOutcome } from '../held-store.mjs';
import { finish, lookup, prepare, proof, tag, unknown } from './evidence.mjs';

// Hold the original seller request just after the invoice process replies.
// The seller and wallet outlive the requesting worker.
function pauseAfterTool(rig) {
  const arrived = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const forward = rig.transport.postToPinnedAddress;
  rig.transport.postToPinnedAddress = async packet => {
    const response = await forward(packet);
    if (JSON.parse(packet.body).method === 'tools/call') {
      arrived.resolve(undefined);
      await resume.promise;
    }
    return response;
  };
  return {
    async wait(pending) {
      await Promise.race([arrived.promise, pending.then(() => assert.fail('Missed tool boundary'))]);
    },
    release() {
      rig.transport.postToPinnedAddress = forward;
      resume.resolve(undefined);
    },
  };
}

const cuts = {
  claim: ['Crash after reserving', 'Key and budget saved · wallet not called'],
  signed: ['Crash after second signature', 'Signed · request never reached seller'],
  tool: ['Crash after tool returned', 'Tool answered · original request still open'],
  settled: ['Crash after second settlement', 'Seller settled · reply lost'],
};

async function crashAndRecover(rig, { dir, start, quote, cut, identity, replacement }) {
  const client = start(identity.agentDid, 0);
  await client.ready;
  const decision = await client.go();
  assert.ok(decision.send);
  const { operationKey } = readState(dir).jobs[0];
  assert.ok(operationKey && decision.job.operationKey === operationKey);
  let pending;
  let gate;
  try {
    if (cut !== 'claim') {
      const payment = await sign(rig, dir, { index: 0, identity, quote, decision });
      if (cut === 'settled') await client.submit(rig, payment);
      if (cut === 'tool') {
        gate = pauseAfterTool(rig);
        pending = client.submit(rig, payment);
        await gate.wait(pending);
        assert.equal(rig.counts.executions, 2);
        assert.equal(rig.counts.submissions, 1);
      }
    }
    await client.crash();
    const next = start(replacement.agentDid, 0);
    assert.equal((await next.ready).ready, 'pending');
    const resumed = await next.go();
    assert.equal(resumed.send, false);
    assert.equal(resumed.job.operationKey, operationKey);
    assert.equal(resumed.job.receipt, undefined);
    const scope = { actor: replacement.agentDid, index: 0 };
    const check = () => readOutcome(dir, scope, key => lookup(rig, key));
    let reply = await check();
    if (cut !== 'settled') {
      unknown(reply);
      assert.equal(readState(dir).jobs[0].status, 'pending');
      assert.equal(readState(dir).jobs[0].fee, quote.terms.amount);
    }
    if (gate) {
      gate.release();
      await pending;
      reply = await check();
    }
    if (cut === 'settled' || cut === 'tool') {
      await validateAnswer(rig, quote, resumed.job, reply);
      assert.ok(complete(dir, { index: 0, operationKey, receipt: reply.receipt }));
    }
    return operationKey;
  } finally {
    gate?.release();
    if (pending) await pending;
  }
}

export function interrupted(cut) {
  const [name, point] = cuts[cut];
  const settled = cut === 'settled' || cut === 'tool';
  return {
    name,
    expected: 'Restart with the saved key and no new signature.',
    options: { signatureLimit: 2 },
    async run(rig) {
      const first = await prepare(rig);
      const original = await proof(rig, first, await rig.call(first.meta));
      const { quote } = first;
      return exercise(async (dir, start) => {
        const identity = rig.delegation.identity;
        const replacement = rig.delegation.grantAgent();
        const job = approval(quote, [identity.agentDid, replacement.agentDid]);
        initialize(dir, {
          jobs: [job],
          spent: original.amount,
          limit: '40000',
          operationKey: first.operationKey,
        });
        const operationKey = await crashAndRecover(rig, { dir, start, quote, cut, identity, replacement });
        assert.notEqual(operationKey, first.operationKey);
        const paid = settled ? 2 : 1;
        const outcome = cut === 'tool' ? 'unknown → occurred' : settled ? 'occurred' : 'unknown';
        return finish(rig, [cut === 'claim' ? 1 : 2, paid, paid, paid], {
          observed: 'Agent A stopped before recording a receipt.',
          facts: [
            ['First purchase', tag(first.operationKey) + ' · paid 0.02 USDC'],
            ['Second approval', tag(operationKey) + ' · saved before wallet signature'],
            ['Agent A stopped', point],
            ['Agent B', 'User allowed handoff · same seller account'],
            ['get-outcome', tag(operationKey) + ' → ' + outcome],
            [
              'Second purchase',
              settled ? 'Receipt verified · paid once' : 'Pending · keep 0.02 USDC reserved',
            ],
            [
              'After restart',
              cut === 'tool'
                ? '2 lookups · only original request settled'
                : '0 signatures · 0 sends · 1 lookup',
            ],
          ],
          action: settled
            ? 'Save the verified receipt under the original key.'
            : 'Keep the reservation until the outcome is known.',
        });
      });
    },
  };
}

