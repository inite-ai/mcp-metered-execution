import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boundNonce, didOf, didUrl, verify } from './paid-call.mjs';

/**
 * fixtures/demo.json is what a buyer kept from one call on the INITE gateway
 * (inite-ai/inite-billing-service, `npm run demo:paid-call -- --bundle …`):
 * the gateway and the wallet are the real code, the chain a stand-in.
 */
const bundle = () => JSON.parse(readFileSync(new URL('./fixtures/demo.json', import.meta.url)));
const outcome = async (b, options) =>
  Object.fromEntries((await verify(b, options)).checks.map((c) => [c.name, c.ok]));
const payloadOf = (jws) => JSON.parse(Buffer.from(jws.split('.')[1], 'base64url').toString());
const withPayload = (jws, change) => {
  const [h, , s] = jws.split('.');
  return `${h}.${Buffer.from(JSON.stringify(change(payloadOf(jws)))).toString('base64url')}.${s}`;
};

test('a call from the gateway is proven without trusting either side', async () => {
  const result = await verify(bundle());
  assert.equal(result.ok, true);
  assert.deepEqual(await outcome(bundle()), {
    key: true,
    offer: true,
    receipt: true,
    'same deal': true,
    terms: true,
    payer: true,
    answer: true,
    chain: null,
  });
});

test('Dera219’s vectors for the bound nonce (FSIG issue 22)', () => {
  const terms = 'fb8527c97ef028313b85610802fbbbd3fb6d766d218a9db4d3c2d2a95623bd6b';
  assert.equal(
    boundNonce(terms, '75dccc19c8f705c3250a582b39f22d08'),
    '0x7b980e8ff493369e379ebccc4d01e7bfd18b1303c4d0be02e296410281a417f7',
  );
  assert.equal(
    boundNonce(terms, 'ebb338f840434ac509b920e436a96729'),
    '0x62e50d82b620cac2cebb365c911740c9fbcc45ee5cb506aecd24f288e032f744',
  );
});

test('a seller cannot raise the amount of an offer it signed', async () => {
  const b = bundle();
  b.offer = withPayload(b.offer, (p) => ({ ...p, amount: '1' }));
  assert.equal((await outcome(b)).offer, false);
});

test('a receipt for other terms is not this offer’s receipt', async () => {
  const b = bundle();
  const other = bundle();
  other.receipt = withPayload(other.receipt, (p) => ({ ...p, termsHash: 'ab'.repeat(32) }));
  assert.equal((await outcome(other)).receipt, false);
  // The same call with other arguments is other terms.
  b.terms = { ...b.terms, argumentsHash: `sha256:${'cd'.repeat(32)}` };
  assert.equal((await outcome(b)).terms, false);
});

test('another answer is not the one that was paid for', async () => {
  const b = bundle();
  b.result = { ...b.result, content: [{ type: 'text', text: 'rain' }] };
  const seen = await outcome(b);
  assert.equal(seen.answer, false);
  assert.equal(seen.receipt, true);
});

test('a key the resource does not publish proves nothing', async () => {
  const b = bundle();
  b.did = { ...b.did, verificationMethod: [] };
  assert.equal((await verify(b)).ok, false);
  const moved = bundle();
  moved.did = { ...moved.did, id: 'did:web:elsewhere.example' };
  assert.equal((await outcome(moved)).key, false);
});

test('the DID document can be fetched by the name of the key', async () => {
  const b = bundle();
  const did = b.did;
  delete b.did;
  assert.equal((await outcome(b)).key, false);
  const asked = [];
  const seen = await outcome(b, {
    fetchDid: true,
    fetch: async (url) => (asked.push(url), { json: async () => did }),
  });
  assert.equal(seen.key, true);
  assert.deepEqual(asked, ['https://billing.example/mcp/s/weather/did.json']);
  assert.equal(didUrl(didOf('https://billing.example/mcp/s/weather')), asked[0]);
});

test('the chain: the transaction spent that nonce and paid that amount', async () => {
  const b = bundle();
  const r = payloadOf(b.receipt);
  const o = payloadOf(b.offer);
  const pad = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
  const logs = (nonce, value) => [
    {
      address: r.asset.toLowerCase(),
      topics: [
        '0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5',
        pad(r.payer),
        nonce,
      ],
      data: '0x',
    },
    {
      address: r.asset.toLowerCase(),
      topics: [
        '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        pad(r.payer),
        pad(o.payTo),
      ],
      data: `0x${BigInt(value).toString(16).padStart(64, '0')}`,
    },
  ];
  const node = (mined) => async () => ({ json: async () => ({ result: mined }) });
  const chain = async (mined) => (await outcome(b, { rpc: 'http://node', fetch: node(mined) })).chain;

  assert.equal(await chain({ status: '0x1', logs: logs(r.nonce, r.amount) }), true);
  assert.equal(await chain({ status: '0x1', logs: logs(`0x${'00'.repeat(32)}`, r.amount) }), false);
  assert.equal(await chain({ status: '0x1', logs: logs(r.nonce, '1') }), false);
  assert.equal(await chain({ status: '0x0', logs: logs(r.nonce, r.amount) }), false);
  assert.equal(await chain(null), false);
});
