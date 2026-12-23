import assert from 'node:assert/strict';
import { paid } from '../protocol.mjs';
import { finish, lookup, prepare, proof, recovered, statement, unknown } from './evidence.mjs';

async function beforeDelivery(rig) {
  const p = await prepare(rig);
  // The client transport has not dispatched its prepared request yet.
  const before = await lookup(rig, p.operationKey);
  unknown(before);
  assert.equal(rig.counts.executions, 0);
  const first = await rig.call(p.meta);
  await proof(rig, p, first);
  recovered(first, await lookup(rig, p.operationKey));
  return finish(rig, [1, 1, 1, 1], {
    observed: 'Unknown before dispatch. One delivery, one receipt.',
    facts: [
      ['Transport', 'Local queue stopped before sending.'],
      ['Lookup', before.outcome + ' · does not prove non-execution.'],
      ['Resume', 'Delivered original request with the original key.'],
    ],
    action: 'Reuse the queued request when non-delivery is known.',
  });
}

async function duringExecution(rig) {
  const p = await prepare(rig);
  const arrived = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const forward = rig.transport.postToPinnedAddress;
  rig.transport.postToPinnedAddress = async packet => {
    arrived.resolve(undefined);
    await resume.promise;
    return forward(packet);
  };
  const pending = rig.call(p.meta);
  try {
    await Promise.race([
      arrived.promise,
      pending.then(() => {
        throw Error('Did not reach the tool boundary');
      }),
    ]);
    const row = await rig.settlements.findCall(rig.server.id, 'demo:' + p.operationKey);
    assert.equal(row.status, 'claimed');
    unknown(await lookup(rig, p.operationKey));
    assert.equal(rig.counts.submissions, 0);
  } finally {
    resume.resolve(undefined);
  }
  const first = await pending;
  await proof(rig, p, first);
  recovered(first, await lookup(rig, p.operationKey));
  return finish(rig, [1, 1, 1, 1], {
    observed: 'Unknown while claimed. Available after confirmation.',
    facts: [
      ['MCP server', 'Claimed the key before the tool answered.'],
      ['Agent lookup', 'unknown → occurred · same key'],
    ],
    limitation: 'Lookup cannot distinguish in-flight from unseen.',
    action: 'Wait and look up the original key again.',
  });
}

function delayed(revert) {
  return async rig => {
    const p = await prepare(rig);
    const wait = rig.chain.waitForTransactionReceipt;
    rig.chain.waitForTransactionReceipt = async () => {
      throw Error('Simulated confirmation timeout');
    };
    const first = await rig.call(p.meta);
    assert.equal(statement(first).settlement.status, 'confirming');
    await proof(rig, p, first);
    const row = await rig.settlements.findCall(rig.server.id, 'demo:' + p.operationKey);
    assert.equal(row.status, 'submitted');
    unknown(await lookup(rig, p.operationKey));
    assert.equal(await rig.balance(), '1000000');
    rig.chain.waitForTransactionReceipt = revert
      ? async input => ({ ...(await wait(input)), status: 'reverted' })
      : wait;
    assert.equal(await rig.settlements.confirm(await rig.settlements.relayer(), rig.tx, row.id), !revert);
    assert.equal(row.status, revert ? 'reverted' : 'mined');
    const answer = await lookup(rig, p.operationKey);
    const retry = await rig.call(p.meta);
    if (revert) {
      unknown(answer);
      assert.equal(retry.error.data.reason, 'invalid_payment');
      assert.match(retry.error.data.detail, /failed/);
    } else {
      recovered(first, answer);
      assert.equal(statement(retry).receipt.signature, answer.receipt);
      assert.equal(answer.savedResult._meta[paid].settlement.status, 'confirming');
      assert.equal(statement(retry).settlement.status, 'confirming');
    }
    return finish(rig, [1, 1, 1, revert ? 0 : 1], {
      observed: revert
        ? 'A provisional result preceded a reverted transfer.'
        : 'Mined transfer, cached statement still says confirming.',
      facts: [
        ['First reply', 'Result + receipt · settlement.status = confirming'],
        ['Lookup', 'unknown → ' + answer.outcome],
        ['Local chain', 'submitted → ' + row.status],
        ['Retry', revert ? 'Refused · no second run' : 'Original receipt · confirming'],
      ],
      limitation: revert
        ? 'A signed result alone does not prove payment.'
        : 'The cached statement records the earlier status.',
      action: 'Reconcile the original tx before any new purchase.',
    });
  };
}

async function concurrent(rig) {
  const p = await prepare(rig);
  const first = await rig.call(p.meta);
  await proof(rig, p, first);
  const results = await Promise.all(Array.from({ length: 6 }, () => lookup(rig, p.operationKey)));
  for (const reply of results) recovered(first, reply);
  return finish(rig, [1, 1, 1, 1], {
    observed: 'Six simultaneous lookups returned one receipt.',
    facts: [
      ['Agent', 'Six request IDs · same operationKey'],
      ['MCP server', 'No extra tool call or transaction.'],
    ],
    action: 'Accept the verified answer once.',
  });
}

function missingAnswer(cause) {
  return async rig => {
    const p = await prepare(rig);
    const store = rig.store.mcpKeptAnswer;
    const key = { mcpServerId: rig.server.id, userId: 'demo', operationKey: p.operationKey };
    const read = () => store.findUnique({ where: { mcpServerId_userId_operationKey: key } });
    let writes = 0;
    const save = store.upsert;
    store.upsert = async args => {
      writes++;
      if (cause === 'Storage write failed') throw Error('Simulated storage failure');
      return save(args);
    };
    if (cause === 'Oversized answer') {
      const forward = rig.transport.postToPinnedAddress;
      rig.transport.postToPinnedAddress = async packet => {
        const response = await forward(packet);
        const body = JSON.parse(response.body);
        body.result.content.push({ type: 'text', text: 'x'.repeat(256 * 1024) });
        return { ...response, body: JSON.stringify(body) };
      };
    }
    const first = await rig.call(p.meta);
    await proof(rig, p, first);
    const row = await read();
    if (cause === 'Retention elapsed') {
      recovered(first, await lookup(rig, p.operationKey));
      row.expiresAt = new Date(Date.now() - 1000);
    } else {
      assert.equal(row, null);
      assert.equal(writes, cause === 'Oversized answer' ? 0 : 1);
    }
    unknown(await lookup(rig, p.operationKey));
    const again = await rig.call(p.meta);
    assert.equal(again.error.data.reason, 'key_used');
    assert.equal(again.error.data.sameCall, true);
    return finish(rig, [1, 1, 1, 1], {
      observed: 'Paid once. Lookup cannot return the answer.',
      facts: [
        ['Original', 'Signed result verified by the observer.'],
        ['Storage', cause],
        ['Agent lookup', 'unknown · no saved result or receipt'],
        ['Paid retry', 'key_used · sameCall = true'],
      ],
      limitation: 'The caller cannot distinguish missing from unseen.',
      action: 'Hold for reconciliation. Avoid a second purchase.',
    });
  };
}

const storageCases = ['Retention elapsed', 'Storage write failed', 'Oversized answer'];

/** @type {import('./evidence.mjs').Scenario[]} */
export const recovery = [
  { name: 'Before dispatch', expected: 'A queued request has no recorded outcome.', run: beforeDelivery },
  {
    name: 'Lookup during execution',
    expected: 'Only a confirmed answer is recoverable.',
    run: duringExecution,
  },
  {
    name: 'Late confirmation',
    expected: 'A mined payment unlocks the original result.',
    run: delayed(false),
  },
  { name: 'Late revert', expected: 'A provisional receipt can precede a revert.', run: delayed(true) },
  { name: 'Concurrent lookups', expected: 'All readers obtain the original signed answer.', run: concurrent },
  ...storageCases.map(name => ({
    name,
    expected: 'No second charge when the answer is missing.',
    run: missingAnswer(name),
  })),
];
