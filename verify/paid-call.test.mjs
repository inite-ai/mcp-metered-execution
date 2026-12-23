import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { boundNonce, receiptNonce, canonical, didOf, didUrl, receiptSummary, resultHash, strictParse, verify } from './paid-call.mjs';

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

// frostyhand's public buyer bundles in FSIG #22, comment 7720870782.
const sepolia = n => new URL(`./fixtures/base-sepolia-case-${n}.json`, import.meta.url);
test('the CLI leads with the signed outcome even when both bundles verify', () => {
  const cli = fileURLToPath(new URL('./paid-call.mjs', import.meta.url));
  const run = n => execFileSync(process.execPath, [cli, fileURLToPath(sepolia(n))], { encoding: 'utf8' });
  assert.match(run(7), /^Receipt outcome  executed\. Answer matches the receipt\./);
  const late = run(10);
  assert.match(late, /^Receipt outcome  not_executed \(paid_after_validUntil\)\. No tool run\./);
  assert.match(late, /Evidence checks passed\. Not checked: chain/);
  assert.doesNotMatch(late, /Answer matches/);
});

test('a not_executed receipt cannot cover an answer or name its hash', async () => {
  const late = JSON.parse(readFileSync(sepolia(10)));
  const appended = await verify({ ...late, result: bundle().result });
  assert.equal(appended.ok, false);
  assert.equal(appended.checks.find(c => c.name === 'answer').ok, false);
  const edited = withPayload(late.receipt, p => ({ ...p, resultHash: '00'.repeat(32) }));
  const forged = await verify({ ...late, receipt: edited });
  assert.equal(forged.checks.find(c => c.name === 'answer').ok, false);
  assert.match(receiptSummary(forged), /unverified/);
  assert.doesNotMatch(receiptSummary(forged), /not_executed/);
});

test('a missing answer alone says nothing about the execution outcome', async () => {
  const older = bundle();
  delete older.result;
  assert.match(receiptSummary(await verify(older)), /unspecified\. Answer unavailable/);
  const executed = JSON.parse(readFileSync(sepolia(7)));
  delete executed.result;
  assert.match(receiptSummary(await verify(executed)), /executed\. Answer unavailable/);
});

test('Dera219’s vectors for the bound nonce (FSIG issue 22)', () => {
  const terms = 'fb8527c97ef028313b85610802fbbbd3fb6d766d218a9db4d3c2d2a95623bd6b';
  assert.equal(
    receiptNonce({version:1, termsHash:terms,idempotencyKey:'75dccc19c8f705c3250a582b39f22d08'}),
    '0x7b980e8ff493369e379ebccc4d01e7bfd18b1303c4d0be02e296410281a417f7',
  );
  assert.equal(
    receiptNonce({version:1, termsHash:terms,idempotencyKey:'ebb338f840434ac509b920e436a96729'}),
    '0x62e50d82b620cac2cebb365c911740c9fbcc45ee5cb506aecd24f288e032f744',
  );
});

test('v2 commits to operationKey only, without trying other versions or names', () => {
  const termsHash = 'fb8527c97ef028313b85610802fbbbd3fb6d766d218a9db4d3c2d2a95623bd6b';
  const operationKey = '75dccc19c8f705c3250a582b39f22d08';
  const receipt = {version:2, operationKey, termsHash};
  assert.equal(boundNonce(termsHash, operationKey), '0x367c1f5aee3bcb61450bf7e4e06c5a63303cad51ffb98e8574dce89da6ffcf72');
  assert.equal(receiptNonce(receipt),boundNonce(termsHash,operationKey));
  assert.equal(receiptNonce({...receipt,idempotencyKey:operationKey}),null);
  assert.equal(receiptNonce({...receipt,version:1}),null);
  assert.equal(receiptNonce({...receipt,version:3}),null);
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
  const chain = async (mined) => (await outcome(b, { rpc: 'snapshot', fetch: node(mined) })).chain;

  assert.equal(await chain({ status: '0x1', logs: logs(r.nonce, r.amount) }), true);
  assert.equal(await chain({ status: '0x1', logs: logs(`0x${'00'.repeat(32)}`, r.amount) }), false);
  assert.equal(await chain({ status: '0x1', logs: logs(r.nonce, '1') }), false);
  assert.equal(await chain({ status: '0x0', logs: logs(r.nonce, r.amount) }), false);
  assert.equal(await chain(null), false);
});

test('Dera219’s vector for a result with numbers: RFC 8785 writes 21.0 as 21', () => {
  const result = JSON.parse(
    '{"content":[{"type":"text","text":"21 C, wind 4 m/s"}],"structuredContent":{"tempC":21.0,"windMs":4.0,"humidity":0.62}}',
  );
  assert.equal(
    canonical(result),
    '{"content":[{"text":"21 C, wind 4 m/s","type":"text"}],"structuredContent":{"humidity":0.62,"tempC":21,"windMs":4}}',
  );
  assert.equal(resultHash(result), '584a72e4f2bdf6286a57a41c4ecd88433542c429ebb03ba4d86cdc6cfdabe1f6');
  // The numbers of RFC 8785, appendix B, that a shortcut gets wrong.
  assert.equal(
    canonical(JSON.parse('[1e-7, 1.2345678901234568e+20, -0.0, 1e21, 333333333.33333329, 4.50]')),
    '[1e-7,123456789012345680000,0,1e+21,333333333.3333333,4.5]',
  );
});

/**
 * fixtures/permit2-calldata.json: the four settlement calls of x402's two
 * Permit2 proxies, encoded by viem from the contracts' signatures. The
 * verifier reads them by word, with no ABI library.
 */
test('the chain, Permit2: the nonce is read from the call to x402’s proxy', async () => {
  const f = JSON.parse(readFileSync(new URL('./fixtures/permit2-calldata.json', import.meta.url)));
  const pad = (a) => `0x${a.slice(2).toLowerCase().padStart(64, '0')}`;
  const UPTO = '0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002';
  const EXACT = '0x402085c248EeA27D92E8b30b2C58ed07f9E20001';
  const SETTLED = '0x97088ec3606cfe8cc112180570d03fcde05f9b8e1bfef8e27784eaf5dd5691b6';
  const WITH_PERMIT = '0xde5b89d10fc800c459329c382fabfcad0be0ed7e5328e01fae04e507b09ef5d8';
  const paid = (scheme, amount, change = {}) => {
    const b = bundle();
    b.offer = withPayload(b.offer, (p) => ({ ...p, scheme, payTo: f.to, asset: f.token }));
    b.receipt = withPayload(b.receipt, (p) => ({
      ...p,
      asset: f.token,
      payer: f.owner,
      nonce: f.nonce,
      amount,
      ...change,
    }));
    return b;
  };
  const logs = (proxy, event, amount) => [
    {
      address: f.token.toLowerCase(),
      topics: [
        '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        pad(f.owner),
        pad(f.to),
      ],
      data: `0x${BigInt(amount).toString(16).padStart(64, '0')}`,
    },
    { address: proxy.toLowerCase(), topics: [event], data: '0x' },
  ];
  const chain = async (b, tx, mined) =>
    (
      await outcome(b, {
        rpc: 'snapshot',
        fetch: async (_url, request) => ({
          json: async () => ({
            result: JSON.parse(request.body).method === 'eth_getTransactionByHash' ? tx : mined,
          }),
        }),
      })
    ).chain;
  const ok = (proxy, event, amount) => ({ status: '0x1', logs: logs(proxy, event, amount) });

  // upto: 1200 settled of the 5000 the payer signed for.
  const upto = { to: UPTO.toLowerCase(), input: f.calldata.uptoSettle };
  assert.equal(await chain(paid('upto', f.settled), upto, ok(UPTO, SETTLED, f.settled)), true);
  assert.equal(
    await chain(
      paid('upto', f.settled),
      { to: UPTO, input: f.calldata.uptoSettleWithPermit },
      ok(UPTO, WITH_PERMIT, f.settled),
    ),
    true,
  );
  // exact through Permit2: the permitted amount is the amount.
  assert.equal(
    await chain(paid('exact', f.max), { to: EXACT, input: f.calldata.exactSettle }, ok(EXACT, SETTLED, f.max)),
    true,
  );
  assert.equal(
    await chain(
      paid('exact', f.max),
      { to: EXACT, input: f.calldata.exactSettleWithPermit },
      ok(EXACT, WITH_PERMIT, f.max),
    ),
    true,
  );

  // Another nonce, another payer, another amount: not this payment.
  const other = `0x${'11'.repeat(32)}`;
  assert.equal(await chain(paid('upto', f.settled, { nonce: other }), upto, ok(UPTO, SETTLED, f.settled)), false);
  assert.equal(
    await chain(paid('upto', f.settled, { payer: `0x${'9'.repeat(40)}` }), upto, ok(UPTO, SETTLED, f.settled)),
    false,
  );
  assert.equal(await chain(paid('upto', '1300'), upto, ok(UPTO, SETTLED, '1300')), false);
  // The same call sent to a contract that is not the proxy proves nothing.
  assert.equal(
    await chain(paid('upto', f.settled), { ...upto, to: `0x${'7'.repeat(40)}` }, ok(UPTO, SETTLED, f.settled)),
    false,
  );
  // The call was made and the money did not move, or the proxy said nothing.
  assert.equal(await chain(paid('upto', f.settled), upto, ok(UPTO, SETTLED, '1')), false);
  assert.equal(await chain(paid('upto', f.settled), upto, ok(UPTO, WITH_PERMIT, f.settled)), false);
  assert.equal(await chain(paid('upto', f.settled), upto, { status: '0x0', logs: [] }), false);
  // The exact proxy's call does not settle an upto offer.
  assert.equal(
    await chain(paid('upto', f.max), { to: EXACT, input: f.calldata.exactSettle }, ok(EXACT, SETTLED, f.max)),
    false,
  );
});

/**
 * fixtures/base-mainnet.json: five settlements other people made on Base,
 * read from a public node on 8 December 2026: one by EIP-3009 and one by each
 * settlement call of x402's two Permit2 proxies. They are not paid calls of
 * this convention and their nonces bind nothing; they show that the verifier
 * reads real transactions. The payer, the payee and the amount in the fixture
 * come from the token's Transfer log, so the words read from the call are
 * checked against what the chain logged.
 */
test('the chain: five real settlements on Base are read right', async () => {
  const real = JSON.parse(readFileSync(new URL('./fixtures/base-mainnet.json', import.meta.url)));
  assert.equal(real.length, 5);
  for (const one of real) {
    const paid = (nonce) => {
      const b = bundle();
      b.offer = withPayload(b.offer, (p) => ({ ...p, scheme: one.scheme, payTo: one.payTo, asset: one.asset }));
      b.receipt = withPayload(b.receipt, (p) => ({
        ...p,
        asset: one.asset,
        payer: one.payer,
        amount: one.amount,
        transaction: one.transaction,
        nonce,
      }));
      return b;
    };
    const node = async (_url, request) => ({
      json: async () => ({
        result: JSON.parse(request.body).method === 'eth_getTransactionByHash' ? one.tx : one.receipt,
      }),
    });
    const chain = async (nonce) => (await outcome(paid(nonce), { rpc: 'snapshot', fetch: node })).chain;
    assert.equal(await chain(one.nonce), true, one.what);
    assert.equal(await chain(`0x${'11'.repeat(32)}`), false, one.what);
  }
});

/**
 * fixtures/base-mainnet-trace.json is the call trace of one of those five
 * (the upto `settleWithPermit`), as a Base node gives it. No settlement inside
 * a batch was found on Base in six days of the proxies' logs, so the batch
 * here is made up: that real trace, put under an outer call.
 */
test('the chain: a settlement inside a batch is read from the trace', async () => {
  const real = JSON.parse(readFileSync(new URL('./fixtures/base-mainnet.json', import.meta.url)));
  const { transaction, trace } = JSON.parse(
    readFileSync(new URL('./fixtures/base-mainnet-trace.json', import.meta.url)),
  );
  const one = real.find((r) => r.transaction === transaction);
  const b = bundle();
  b.offer = withPayload(b.offer, (p) => ({ ...p, scheme: one.scheme, payTo: one.payTo, asset: one.asset }));
  b.receipt = withPayload(b.receipt, (p) => ({
    ...p,
    asset: one.asset,
    payer: one.payer,
    amount: one.amount,
    transaction,
    nonce: one.nonce,
  }));
  const batcher = `0x${'7'.repeat(40)}`;
  const chain = async (traced) => {
    const seen = await verify(b, {
      rpc: 'snapshot',
      fetch: async (_url, request) => {
        const method = JSON.parse(request.body).method;
        return {
          json: async () =>
            method === 'eth_getTransactionByHash'
              ? { result: { to: batcher, input: '0x82ad56cb' } }
              : method === 'debug_traceTransaction'
                ? traced === null
                  ? { error: { code: -32601, message: 'not available' } }
                  : { result: traced }
                : { result: one.receipt },
        };
      },
    });
    return seen.checks.find((c) => c.name === 'chain');
  };
  const under = (inner) => ({ type: 'CALL', to: batcher, input: '0x82ad56cb', calls: [inner] });

  const read = await chain(under(trace));
  assert.equal(read.ok, true);
  assert.match(read.detail, /read from the trace/);
  // The proxy's call reverted, or the batch around it did: nothing was settled by it.
  assert.equal((await chain(under({ ...trace, error: 'execution reverted' }))).ok, false);
  assert.equal((await chain({ ...under(trace), error: 'execution reverted' })).ok, false);
  // The proxy's code run as somebody else is not the proxy.
  assert.equal((await chain(under({ ...trace, type: 'DELEGATECALL' }))).ok, false);
  // A node that gives no trace: not passed, and the reason is said.
  const blind = await chain(null);
  assert.equal(blind.ok, false);
  assert.match(blind.detail, /gives no trace/);
});

/**
 * fixtures/base-mainnet-call.json is what the buyer kept from one paid call
 * of this convention settled on Base on 9 December 2026: 0.02 USDC, block
 * 68168062, transaction 0xd401e714…3224b9. The gateway and the wallet
 * are the real code of inite-ai/inite-billing-service
 * (`npm run demo:paid-call -- --live`); the keys were local, the tool a
 * stand-in, the host name in the DID not a real host. The chain's answer is
 * kept beside it so the test needs no node; with `--rpc` the same bundle
 * passes against Base itself.
 */
test('one real paid call, settled on Base: all eight checks', async () => {
  const kept = JSON.parse(readFileSync(new URL('./fixtures/base-mainnet-call.json', import.meta.url)));
  const chain = JSON.parse(
    readFileSync(new URL('./fixtures/base-mainnet-call-chain.json', import.meta.url)),
  );
  const node = async (_url, request) => ({
    json: async () => ({
      result: JSON.parse(request.body).method === 'eth_getTransactionByHash' ? chain.tx : chain.receipt,
    }),
  });
  const seen = await verify(kept, { rpc: 'snapshot', fetch: node });
  assert.equal(seen.ok, true);
  assert.deepEqual(
    seen.checks.map((c) => c.ok),
    [true, true, true, true, true, true, true, true],
  );
  assert.equal(seen.receipt.transaction, chain.transaction);
  assert.match(seen.checks.find((c) => c.name === 'terms').detail, /which is these arguments/);
  // Other arguments than the ones the terms name: not the call that was paid for.
  const elsewhere = await verify({ ...kept, arguments: { city: 'Porto' } }, { rpc: 'snapshot', fetch: node });
  assert.equal(elsewhere.checks.find((c) => c.name === 'terms').ok, false);
  // Another answer under the same receipt, or the receipt of the made-up call: not this payment.
  const other = await verify({ ...kept, result: { content: [{ type: 'text', text: 'rain' }] } }, { rpc: 'snapshot', fetch: node });
  assert.equal(other.checks.find((c) => c.name === 'answer').ok, false);
  const madeUp = await verify(bundle(), { rpc: 'snapshot', fetch: node });
  assert.equal(madeUp.checks.find((c) => c.name === 'chain').ok, false);
});

/**
 * Which `_meta` members are left out of `resultHash`, with the two hashes a
 * second implementation got for the real call (Dera219, FSIG issue 22): the
 * right one, and the one it gets if an emptied `_meta` is kept as `{}`.
 */
test('resultHash: the gateway’s two members go, and an emptied _meta with them', () => {
  const kept = JSON.parse(readFileSync(new URL('./fixtures/base-mainnet-call.json', import.meta.url)));
  const sha = (value) => createHash('sha256').update(canonical(value), 'utf8').digest('hex');
  const { _meta, ...answer } = kept.result;
  assert.deepEqual(Object.keys(_meta).sort(), ['ai.inite/paid-calls', 'x402/payment-response']);
  const right = '589105c0d63a71497cc6864548f71b48381b2486a97cf68896c07903885e3508';
  assert.equal(resultHash(kept.result), right);
  assert.equal(sha(answer), right);
  assert.equal(sha({ ...answer, _meta: {} }), 'c01bafda855bbed3a63ae23ae50a5ec0130e2b5bb9f71332da986f1c5c7c1015');
  // A tool's own empty `_meta` is the same answer; a member of its own stays in the hash.
  assert.equal(resultHash({ ...answer, _meta: {} }), right);
  const own = { ...answer, _meta: { ..._meta, 'example.com/trace': 'abc' } };
  assert.equal(resultHash(own), sha({ ...answer, _meta: { 'example.com/trace': 'abc' } }));
  assert.notEqual(resultHash(own), right);
});

test('FSIG #22 case 9b: the recovered answer still matches the original receipt', async () => {
  const kept = JSON.parse(readFileSync(new URL('./fixtures/base-mainnet-call.json', import.meta.url)));
  const signed = payloadOf(kept.receipt).resultHash;
  assert.equal(resultHash(kept.result), signed);

  // Model just the lookup response. The original tool result travels inside it.
  const vectors = JSON.parse(readFileSync(new URL('./fixtures/paid-recovery.json', import.meta.url)));
  const fields = id => vectors.find(row => row.case === id).lookup;
  const lookup = { ...fields(29), replayed: true, receipt: kept.receipt, savedResult: structuredClone(kept.result) };
  assert.equal(lookup.outcome, 'occurred');
  assert.equal(lookup.answer, 'available');
  assert.equal(lookup.settlement.status, 'confirmed');
  const statement = lookup.savedResult._meta['ai.inite/paid-calls'];
  assert.equal(statement.receipt.signature, kept.receipt);
  assert.equal(resultHash(lookup.savedResult), signed);
  const recovered = await outcome({ ...kept, receipt: statement.receipt.signature, result: lookup.savedResult });
  assert.equal(recovered.receipt, true);
  assert.equal(recovered.answer, true);
  // The receipt remains verifiable after the answer is gone. Do not
  // reconstruct the missing body or imply that its contents were checked.
  const expired = { ...fields(32), receipt: lookup.receipt };
  assert.equal(expired.answer, 'unavailable');
  assert.equal(expired.outcome, lookup.outcome);
  const { result, ...evidence } = kept;
  const after = await verify({ ...evidence, receipt: expired.receipt });
  assert.equal(after.receipt.resultHash, signed);
  assert.equal(after.checks.find(c => c.name === 'receipt').ok, true);
  assert.equal(after.checks.find(c => c.name === 'answer').ok, null);

  // A same-payment x402 retry can also mark the excluded charge statement.
  statement.replayed = true;
  assert.equal(resultHash(lookup.savedResult), signed);
  statement.replayed = false;

  // Adding #20 metadata after signing changes the answer, even with the same content.
  lookup.savedResult._meta['io.github.kingyewchoo/call-outcome'] = { outcome: 'occurred' };
  assert.equal(resultHash(lookup.savedResult), 'bfd1f166db6ae06a0846c9c02121ed8a05c08eafe265d53e51b1946b13b3b5b2');
  const checks = await outcome({ ...kept, result: lookup.savedResult });
  assert.equal(checks.receipt, true);
  assert.equal(checks.answer, false);
});

test('one signed receipt supports independent unchecked, unavailable, mismatch and confirmed reports', async () => {
  const kept = JSON.parse(readFileSync(new URL('./fixtures/base-mainnet-call.json',import.meta.url)));
  const saved = JSON.parse(readFileSync(new URL('./fixtures/base-mainnet-call-chain.json',import.meta.url)));
  const original = structuredClone(kept);
  const rpc = 'https://node.example/path?label=test';
  const observe = async options => (await verify(kept,options)).checks.find(check=>check.name==='chain');
  const offline = await observe({});
  assert.equal(offline.status,'unchecked');
  assert.equal(offline.exhausted,false);
  assert.equal(offline.source,'offline');
  const mined = {...saved.receipt,transactionHash:saved.transaction,blockNumber:'0x'+saved.block.toString(16)};
  const reader = receipt => async (_url,{body}) => {
    const {method} = JSON.parse(body);
    const result = {eth_getTransactionReceipt:receipt,eth_chainId:'0x2105',eth_blockNumber:'0x'+(saved.block+5).toString(16)}[method];
    return Response.json({result});
  };
  for(const fetch of [reader(null),async()=>{throw Error('timeout')},async()=>Response.json({error:{code:-1}}),
      async()=>new Response('offline',{status:503}),reader({status:'0x1'}),reader(saved.receipt)]) {
    const missing=await observe({rpc,fetch});
    assert.equal(missing.status,'unavailable');
    assert.equal(missing.ok,false);
    assert.equal(missing.exhausted,false);
  }
  const wrong=await observe({rpc,fetch:reader({...mined,status:'0x0'})});
  assert.equal(wrong.status,'mismatch');
  assert.equal(wrong.ok,false);
  const confirmed=await observe({rpc,fetch:reader(mined)});
  assert.equal(confirmed.status,'confirmed');
  assert.equal(confirmed.confirmations,6);
  assert.equal(confirmed.window.block,saved.block);
  assert.equal(confirmed.source,'https://node.example');
  assert.equal(confirmed.exhausted,true);
  assert.ok(Number.isFinite(Date.parse(confirmed.checkedAt)));
  assert.deepEqual(kept,original);
});

/**
 * Text that JSON.parse accepts and changes on the way in. Two answers that
 * differ only there would share a `resultHash`, or one honest answer would
 * get two from two parsers, so a bundle holding such text is refused.
 */
test('text that two parsers read differently is refused before it is hashed', () => {
  // What JSON.parse makes of it: the reason the text itself has to be read.
  assert.equal(canonical(JSON.parse('{"n":12345678901234567890}')), '{"n":12345678901234567000}');
  assert.equal(canonical(JSON.parse('{"n":12345678901234567891}')), '{"n":12345678901234567000}');
  assert.equal(canonical(JSON.parse('{"a":1,"a":2}')), '{"a":2}');
  assert.throws(() => strictParse('{"n":12345678901234567890}'), /beyond 2\^53/);
  assert.throws(() => strictParse('[9007199254740992]'), /beyond 2\^53/);
  assert.throws(() => strictParse('{"a":1,"a":2}'), /used twice/);
  // The same name spelled with an escape is still the same name.
  assert.throws(() => strictParse('[{"x":{"a":1,"\\u0061":2}}]'), /used twice/);
  assert.throws(() => strictParse('["\\ud800"]'), /lone surrogate/);
  assert.throws(() => canonical({ text: '\ud800' }), /lone surrogate/);
  assert.throws(() => canonical({ '\ud800': 1 }), /lone surrogate/);
  assert.throws(() => strictParse('{} x'), /after the value/);
  // What stays: the edge of exact integers, doubles written with an exponent
  // (RFC 8785's own vectors), a surrogate pair, and the same name in two objects.
  const kept = '{"a":[9007199254740991,-9007199254740991,1e21,1.2345678901234568e+20,-0,4.50],"b":"\\ud83d\\ude00","c":[{"k":1},{"k":2}]}';
  assert.deepEqual(strictParse(kept), JSON.parse(kept));
  assert.equal(canonical(strictParse(kept)), '{"a":[9007199254740991,-9007199254740991,1e+21,123456789012345680000,0,4.5],"b":"😀","c":[{"k":1},{"k":2}]}');
});

/**
 * An answer no hash can name is still paid for and delivered: the seller signs
 * a receipt that says so. The verifier reports it and fails nothing, and fails
 * when unhashable text sits under a receipt that does name an answer.
 */
test('a receipt that says unattested names no answer; unhashable text under a resultHash fails', async () => {
  const kept = bundle();
  const honest = await verify(kept, { refusedText: 'the integer 12345678901234567890 is beyond 2^53 - 1' });
  const answer = honest.checks.find((c) => c.name === 'answer');
  assert.equal(answer.ok, false);
  assert.match(answer.detail, /cannot be hashed/);
  // The same checks with a receipt payload that says unattested: built here, so its
  // signature is not the seller's and only the answer check is looked at.
  const [head, body, sig] = kept.receipt.split('.');
  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  delete payload.resultHash;
  payload.unattested = 'result_not_hashable';
  const said = { ...kept, receipt: [head, Buffer.from(canonical(payload)).toString('base64url'), sig].join('.') };
  const seen = await verify(said, { refusedText: 'x' });
  const reported = seen.checks.find((c) => c.name === 'answer');
  assert.equal(reported.ok, null);
  assert.match(reported.detail, /did not attest the answer: result_not_hashable/);
});
