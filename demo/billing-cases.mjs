import assert from 'node:assert/strict';
import { loseReply } from './delivery.mjs';
import { probeTool } from './tool-probe.mjs';
import { discover } from './protocol.mjs';
import { createRig, paid } from './billing.mjs';
import { recoverOperation } from './recovery.mjs';
import { resultHash, verify } from '../verify/paid-call.mjs';

const once = { signatures: 1, executions: 1, submissions: 1 };
const statementOf = reply => reply.result._meta[paid];

function samePurchase(first, retry) {
  const statement = statementOf(first);
  assert.equal(statement.replayed, false);
  assert.deepEqual(statementOf(retry), { ...statement, replayed: true }, 'Saved receipt or charge changed');
  assert.equal(resultHash(first.result), resultHash(retry.result));
  assert.deepEqual(
    retry.result._meta['x402/payment-response'],
    first.result._meta['x402/payment-response'],
    'Payment response changed',
  );
}

// Hold the first request at the tool boundary. A Promise.all on a cached
// result alone would miss the race between claiming and executing a call.
async function race(rig, meta) {
  const arrived = Promise.withResolvers();
  const release = Promise.withResolvers();
  const original = rig.transport.postToPinnedAddress;
  rig.transport.postToPinnedAddress = async req => {
    arrived.resolve(undefined);
    await release.promise;
    return original(req);
  };
  const first = rig.call(meta);
  try {
    await Promise.race([
      arrived.promise,
      first.then(() => {
        throw Error('Tool was never reached');
      }),
    ]);
    const retries = await Promise.all(Array.from({ length: 4 }, () => rig.call(meta)));
    for (const reply of retries) {
      assert.equal(reply.error?.data?.reason, 'invalid_payment');
      assert.match(reply.error.data.detail, /still in progress/);
    }
  } finally {
    release.resolve(undefined);
  }
  const response = await first;
  const replays = await Promise.all(Array.from({ length: 4 }, () => rig.call(meta)));
  for (const retry of replays) samePurchase(response, retry);
  return response;
}

async function pending(rig, meta) {
  const wait = rig.chain.waitForTransactionReceipt;
  rig.chain.waitForTransactionReceipt = async () => {
    throw Error('Injected receipt timeout');
  };
  const first = await rig.call(meta);
  assert.equal(statementOf(first).settlement.status, 'confirming');
  const row = await rig.settlements.findCall(rig.server.id, 'demo:' + meta[paid].operationKey);
  assert.equal(row.status, 'submitted');
  samePurchase(first, await rig.call(meta));
  rig.chain.waitForTransactionReceipt = wait;
  assert.equal(await rig.settlements.confirm(await rig.settlements.relayer(), rig.tx, row.id), true);
  assert.equal(row.status, 'mined');
  return first;
}

export async function billingCase(root, id) {
  const rig = await createRig(root);
  try {
    await discover(rig);
    return await exercise(rig, id);
  } finally {
    await rig.ledger.close();
  }
}
async function exercise(rig, id) {
  const quote = await rig.quote();
  const authorization = await rig.authorize(quote);
  const { meta } = authorization;
  const { terms, offer } = quote;
  let first;
  let observed;
  let comparison;
  switch (id) {
    case 1:
      first = await rig.call(meta);
      assert.equal(statementOf(first).replayed, false);
      observed = 'Paid call succeeded. Receipt and tool output verified.';
      break;
    case 2:
      first = await rig.call(meta);
      samePurchase(first, await rig.call(meta));
      observed = 'New JSON-RPC id, same payment, identical receipt.';
      break;
    case 3: {
      const { host, first: intercepted } = await loseReply(rig, meta);
      const { reply } = await host.retry();
      samePurchase(intercepted, reply);
      first = intercepted;
      observed = 'Reply dropped after settlement. Original receipt recovered.';
      break;
    }
    case 4: {
      const recovered = await recoverOperation(rig, { authorization, offer: quote });
      first = recovered.first;
      samePurchase(first, { result: recovered.lookup.reply.result.savedResult });
      observed = 'New process restored operationKey and termsHash. Local lookup returned the same receipt.';
      break;
    }
    case 5: {
      first = await rig.call(meta);
      rig.server.creditsPerCall = 3;
      const next = await rig.quote();
      assert.equal(next.terms.amount, '30000');
      assert.notEqual(next.hash, quote.hash);
      samePurchase(first, await rig.call(meta));
      observed = 'New quote 0.03 USDC. Replay retained the original 0.02 USDC.';
      break;
    }
    case 9:
      first = await race(rig, meta);
      observed = '4 in-flight duplicates refused. 4 concurrent replays matched.';
      break;
    case 11:
      first = await pending(rig, meta);
      observed = 'Timeout → confirming. Retry matched. Same tx later mined.';
      break;
    case 14: {
      first = await rig.call(meta);
      const swap = await probeTool(rig, { quote, meta });
      samePurchase(first, await rig.call(meta));
      const { tool, alternate, amount, alternateAmount, code, reason, detail, balance } = swap;
      comparison = { tool, alternate, amount, alternateAmount, code, reason, detail, balance };
      observed = 'Different tool rejected. Original receipt recovered.';
      break;
    }
    default:
      throw Error('Unknown Billing scenario');
  }
  const statement = statementOf(first);
  const proof = await verify({
    did: rig.did,
    offer,
    terms,
    receipt: statement.receipt.signature,
    result: first.result,
    arguments: rig.exchanges[0].request.params.arguments,
  });
  assert.ok(proof.ok);
  assert.equal(proof.receipt.transaction, rig.tx);
  assert.equal(proof.receipt.resultHash, resultHash(rig.exchanges[0].result));
  assert.equal(proof.receipt.amount, '20000');
  assert.deepEqual(rig.counts, once);
  return { observed, comparison, counts: rig.counts, tx: rig.tx, resultHash: proof.receipt.resultHash };
}
