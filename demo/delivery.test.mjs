import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buyerAttempt, dropFirstReply } from './delivery.mjs';
import { paid } from './protocol.mjs';

test('the buyer receives a timeout without the intercepted result and retries only the original request', async () => {
  const sent = [];
  const signed = { settlement: { transaction: 'test-tx' }, receipt: { signature: 'test-receipt' } };
  const transport = dropFirstReply(async request => {
    sent.push(request);
    const replayed = sent.length > 1;
    return { id: request.id, result: { text: 'private answer', _meta: { [paid]: { ...signed, replayed } } } };
  });
  const request = meta => ({ id: sent.length + 1, params: { _meta: meta } });
  const buyer = await buyerAttempt({ request, send: transport.send }, { key: 'test-purchase' });
  assert.equal(buyer.timeout, 'ETIMEDOUT');
  assert.equal(buyer.response, undefined);
  assert.doesNotMatch(JSON.stringify(buyer), /private answer|test-receipt|test-tx/);
  assert.equal(transport.captured.result.text, 'private answer');
  const { reply } = await buyer.retry();
  assert.equal(reply.result._meta[paid].replayed, true);
  assert.equal(reply.result.text, 'private answer');
  assert.equal(transport.captured.id, 1);
  assert.deepEqual(
    sent.map(m => m.id),
    [1, 2],
  );
  assert.deepEqual(sent[0].params, sent[1].params);
});

test('payment refusals and unsettled results are delivered normally, and unrelated failures propagate', async () => {
  const request = () => ({ id: 1 });
  for (const response of [
    { error: { code: 402 } },
    { result: { isError: true } },
    {
      result: {
        _meta: {
          [paid]: {
            replayed: false,
            receipt: { signature: 'x' },
            settlement: { transaction: 'x', status: 'confirming' },
          },
        },
      },
    },
  ]) {
    const link = dropFirstReply(async () => response);
    const host = await buyerAttempt({ request, send: link.send }, {});
    assert.equal(host.response, response);
    assert.equal(host.retry, undefined);
    assert.equal(link.captured, undefined);
  }
  const send = async () => {
    throw Error('gateway unavailable');
  };
  await assert.rejects(buyerAttempt({ request, send }, {}), /gateway unavailable/);
});
