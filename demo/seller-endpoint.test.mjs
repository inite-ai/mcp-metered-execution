import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sellerEndpoint } from './seller-endpoint.mjs';
import { capabilitiesKey, declared, paid, revision, versionKey } from './protocol.mjs';

function request(meta) {
  return {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'invoice_balance', arguments: { invoiceId: 'INV-1042' }, _meta: meta },
  };
}

test('the seller rejects invalid MCP envelopes before contacting Billing', async () => {
  const service = { handle: () => assert.fail('Billing invoked') };
  const send = sellerEndpoint({ service, server: { slug: 'invoices' } }, { userId: 'test' });
  for (const meta of [
    undefined,
    {},
    { [versionKey]: revision },
    { [capabilitiesKey]: {} },
    { ...declared, [capabilitiesKey]: [] },
  ]) {
    assert.equal((await send(request(meta))).error.code, -32602);
  }
  const unsupported = await send(request({ ...declared, [versionKey]: '1900-01-01' }));
  assert.equal(unsupported.error.code, -32022);
  assert.deepEqual(unsupported.error.data, { requested: '1900-01-01', supported: [revision] });
  const missing = await send(request({ ...declared, [capabilitiesKey]: {}, [paid]: {} }));
  assert.equal(missing.error.code, -32021);
  assert.deepEqual(missing.error.data.requiredCapabilities, { extensions: { [paid]: {} } });
});

test('the local transport passes through Billing replies without synthesizing a quote', async () => {
  const call = request(declared);
  const caller = { userId: 'test' };
  const data = { reason: 'payment_required', accepts: [{ method: 'prepaid' }] };
  const result = {
    resultType: 'complete',
    isError: true,
    _meta: { [paid]: data },
    structuredContent: data,
    content: [{ type: 'text', text: JSON.stringify(data) }],
  };
  for (const payload of [
    { result },
    { error: { code: -32402, message: 'Payment required', data } },
    { error: { code: -32602, message: 'Invalid params' } },
  ]) {
    const response = { jsonrpc: '2.0', id: call.id, ...payload };
    const service = {
      async handle(slug, identity, message, body) {
        assert.equal(slug, 'invoices');
        assert.equal(identity, caller);
        assert.deepEqual(message, call);
        assert.equal(body, JSON.stringify(call));
        return { body: JSON.stringify(response) };
      },
    };
    const send = sellerEndpoint({ service, server: { slug: 'invoices' } }, caller);
    assert.deepEqual(await send(call), response);
  }
});
