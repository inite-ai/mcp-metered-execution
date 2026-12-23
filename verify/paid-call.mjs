#!/usr/bin/env node
/**
 * Check one paid MCP tool call without trusting the buyer or the seller.
 *
 *   node verify/paid-call.mjs bundle.json [--rpc https://…] [--fetch-did]
 *
 * A bundle is what the buyer keeps from one call:
 *
 *   offer    the seller's signed offer (compact JWS), from the refusal
 *   receipt  the seller's signed receipt (compact JWS), from the result
 *   did      the seller's DID document (or --fetch-did to get it by the kid)
 *   terms    optional: the terms object the offer names by its hash
 *   arguments optional: the arguments the call was made with
 *   result   optional: the tool's result, to check against the receipt
 *
 * What is checked, in order:
 *
 *   1. key        the key in the DID document is the one both signatures name,
 *                 and the DID is the one of the resource that was paid for
 *   2. offer      the seller signed the offer
 *   3. receipt    the seller signed the receipt
 *   4. same deal  offer and receipt name the same terms, payee, asset, network;
 *                 the receipt charges no more than the offer
 *   5. terms      `terms` hashes to the `termsHash` both name, and
 *                 `arguments` to the `argumentsHash` in the terms (if given)
 *   6. payer      the payment's nonce is SHA-256(JCS({operationKey, termsHash})) for receipt v2:
 *                 the payer's own signature covers these terms
 *   7. answer     `result` hashes to the receipt's `resultHash` (if given).
 *                 A receipt that says `unattested` names no answer: reported,
 *                 not failed. Text no hash can name under a receipt that does
 *                 name an answer fails.
 *                 Hashed without `_meta["x402/payment-response"]` and without
 *                 the extension's own statement in `_meta`; a `_meta` that is
 *                 then empty is left out too
 *   8. chain      with --rpc: the transaction spent that nonce for that payer
 *                 on that token, and moved the amount to the payee. EIP-3009
 *                 says so in a log; Permit2 says nothing, so there the nonce
 *                 is read from the arguments of the call to x402's proxy,
 *                 and from the node's trace when that call is inside a batch
 *
 * No dependencies: Node 20 or later.
 */
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PAID_CALLS = 'ai.inite/paid-calls';
const X402_RESPONSE = 'x402/payment-response';
/** keccak256("AuthorizationUsed(address,bytes32)"), the event EIP-3009 emits for a spent nonce. */
const AUTHORIZATION_USED = '0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5';
/** keccak256("Transfer(address,address,uint256)"). */
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/** keccak256 of the two events x402's Permit2 proxies emit. */
const SETTLED = '0x97088ec3606cfe8cc112180570d03fcde05f9b8e1bfef8e27784eaf5dd5691b6';
const SETTLED_WITH_PERMIT = '0xde5b89d10fc800c459329c382fabfcad0be0ed7e5328e01fae04e507b09ef5d8';
/**
 * x402's Permit2 proxies (contracts/evm/src in the x402 repository), the same
 * address on every chain. Every argument before the signature is of fixed
 * size, so each sits at a known word of the call: `at` is the word where the
 * Permit2 permit begins (token, permitted amount, nonce, deadline). `upto`
 * has the settled amount after the permit; `exact` settles the permitted one.
 * `settleWithPermit` has the five words of an EIP-2612 permit in front.
 */
const PROXIES = [
  {
    scheme: 'exact',
    address: '0x402085c248EeA27D92E8b30b2C58ed07f9E20001',
    calls: {
      '0x13cd3b53': { at: 0, event: SETTLED },
      '0xfa340378': { at: 5, event: SETTLED_WITH_PERMIT },
    },
  },
  {
    scheme: 'upto',
    address: '0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002',
    calls: {
      '0xff11e7b4': { at: 0, event: SETTLED },
      '0x016c1748': { at: 5, event: SETTLED_WITH_PERMIT },
    },
  },
];

/**
 * RFC 8785 for values parsed from JSON. Numbers are written as ECMAScript
 * writes them, which is the rule of RFC 8785 (section 3.2.2.3): 21.0 is `21`.
 */
export function canonical(value) {
  if (typeof value === 'string' && !value.isWellFormed()) {
    throw new Error('a string with a lone surrogate has no RFC 8785 text');
  }
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${canonical(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * JSON.parse for text whose hash will be compared, refusing what two parsers
 * read differently (RFC 7493, I-JSON). Three things pass JSON.parse and change
 * the value on the way in, so two different answers would share a hash, or one
 * honest answer would get two:
 *
 *   - a name used twice in one object (which one wins depends on the parser);
 *   - an integer written out beyond 2^53 - 1 (`12345678901234567890` is read
 *     as …567000; write such a number as a string);
 *   - a string with a lone surrogate (it has no UTF-8 form).
 */
export function strictParse(text) {
  let at = 0;
  const fail = (why) => {
    throw new Error(`not hashable JSON at ${at}: ${why}`);
  };
  const space = () => {
    while (' \t\n\r'.includes(text[at]) && at < text.length) at++;
  };
  const string = () => {
    const from = at++;
    while (at < text.length && text[at] !== '"') at += text[at] === '\\' ? 2 : 1;
    if (at >= text.length) fail('a string does not end');
    const value = JSON.parse(text.slice(from, ++at));
    if (!value.isWellFormed()) fail('a string has a lone surrogate');
    return value;
  };
  const value = () => {
    space();
    const c = text[at];
    if (c === '"') string();
    else if (c === '{') {
      const names = new Set();
      at++;
      for (space(); text[at] !== '}'; space()) {
        if (names.size && text[at++] !== ',') fail('expected , or }');
        space();
        if (text[at] !== '"') fail('expected a name');
        const name = string();
        if (names.has(name)) fail(`the name ${JSON.stringify(name)} is used twice`);
        names.add(name);
        space();
        if (text[at++] !== ':') fail('expected :');
        value();
      }
      at++;
    } else if (c === '[') {
      at++;
      let some = false;
      for (space(); text[at] !== ']'; space()) {
        if (some && text[at++] !== ',') fail('expected , or ]');
        some = true;
        value();
      }
      at++;
    } else {
      const token = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(at, at + 400));
      if (!token) fail('expected a value');
      if (/^-?\d+$/.test(token[0]) && !Number.isSafeInteger(Number(token[0]))) {
        fail(`the integer ${token[0]} is beyond 2^53 - 1 and would be read as another number`);
      }
      at += token[0].length;
    }
  };
  value();
  space();
  if (at !== text.length) fail('text after the value');
  return JSON.parse(text);
}

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

export const boundNonce = (termsHash, operationKey) =>
  `0x${sha256(canonical({ operationKey, termsHash }))}`;

// Historical evidence is immutable. Only the signed receipt version chooses
// the digest. Never try a second key or a second spelling after a mismatch.
export function receiptNonce(receipt) {
  const { version, operationKey, idempotencyKey, termsHash } = receipt;
  if (version === 2 && typeof operationKey === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(operationKey) && !Object.hasOwn(receipt,'idempotencyKey'))
    return boundNonce(termsHash, operationKey);
  if (version === 1 && typeof idempotencyKey === 'string' && idempotencyKey && !Object.hasOwn(receipt,'operationKey'))
    return `0x${sha256(canonical({ idempotencyKey, termsHash }))}`;
  return null;
}

/**
 * The result as the seller's tool gave it: without the two `_meta` members the
 * gateway adds, and without `_meta` itself when nothing else is in it (an
 * empty `_meta: {}` would hash differently from none).
 */
export function canonicalResult(result) {
  const { _meta, ...rest } = result;
  const kept = Object.entries(_meta && typeof _meta === 'object' ? _meta : {}).filter(
    ([k]) => k !== PAID_CALLS && k !== X402_RESPONSE,
  );
  return canonical(kept.length ? { ...rest, _meta: Object.fromEntries(kept) } : rest);
}

export function resultHash(result) {
  return sha256(canonicalResult(result));
}

/** `https://host/a/b` as did:web, which resolves to `https://host/a/b/did.json`. */
export function didOf(resource) {
  const url = new URL(resource);
  const path = url.pathname.split('/').filter(Boolean).map(encodeURIComponent);
  return ['did:web', encodeURIComponent(url.host), ...path].join(':');
}

export function didUrl(did) {
  const [host, ...path] = did.replace(/^did:web:/, '').split(':').map(decodeURIComponent);
  return `https://${host}/${path.length ? `${path.join('/')}/did.json` : '.well-known/did.json'}`;
}

function open(jws) {
  const [head, body, signature, ...rest] = String(jws).split('.');
  if (!head || !body || !signature || rest.length) return null;
  try {
    return {
      header: JSON.parse(Buffer.from(head, 'base64url').toString('utf8')),
      payload: JSON.parse(Buffer.from(body, 'base64url').toString('utf8')),
      signed: Buffer.from(`${head}.${body}`),
      signature: Buffer.from(signature, 'base64url'),
    };
  } catch {
    return null;
  }
}

function signedBy(part, jwk) {
  try {
    return (
      part.header.alg === 'EdDSA' &&
      verifySignature(null, part.signed, createPublicKey({ key: jwk, format: 'jwk' }), part.signature)
    );
  } catch {
    return false;
  }
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const topicOf = (address) => `0x${String(address).slice(2).toLowerCase().padStart(64, '0')}`;

const addressOf = (word) => `0x${word.slice(24)}`;

/** What a call to one of x402's Permit2 proxies says it settles, or why it cannot be read. */
function permit2Call(tx, scheme) {
  const proxy = PROXIES.find((p) => same(p.address, tx.to));
  if (!proxy) return { problem: 'the transaction is not a call to x402’s Permit2 proxy' };
  if (proxy.scheme !== scheme) return { problem: `the transaction settles ${proxy.scheme}, the offer is ${scheme}` };
  const input = String(tx.input ?? '').toLowerCase();
  const call = proxy.calls[input.slice(0, 10)];
  if (!call) return { problem: 'the transaction calls something other than settle on the proxy' };
  const word = (i) => input.slice(10 + 64 * i, 74 + 64 * i);
  const upto = scheme === 'upto' ? 1 : 0;
  if (word(call.at + 5 + upto).length !== 64) return { problem: 'the call is cut short' };
  return {
    proxy: proxy.address,
    event: call.event,
    token: addressOf(word(call.at)),
    permitted: BigInt(`0x${word(call.at + 1)}`),
    nonce: BigInt(`0x${word(call.at + 2)}`),
    amount: BigInt(`0x${word(call.at + (upto ? 4 : 1))}`),
    owner: addressOf(word(call.at + 4 + upto)),
    to: addressOf(word(call.at + 5 + upto)),
  };
}

/**
 * The calls to x402's proxies inside a transaction that calls something else
 * (a batch, as x402's `erc20ApprovalGasSponsoring` sends), from the node's
 * call trace. Only a plain call that did not revert, under callers that did
 * not revert, counts: a delegate call runs the proxy's code as somebody else,
 * and Permit2 would not take the payer's signature from it.
 */
function settlementsIn(trace) {
  const found = [];
  const walk = (frame) => {
    if (!frame || frame.error) return;
    if (frame.type === 'CALL' && PROXIES.some((p) => same(p.address, frame.to))) {
      found.push({ to: frame.to, input: frame.input });
    }
    for (const inner of frame.calls ?? []) walk(inner);
  };
  walk(trace);
  return found;
}

// The query, its coverage and its result belong to the observer. A later
// check may see more evidence without changing a byte of the signed bundle.
function chainReader(rpc, fetcher) {
  return async (method, params) => {
    const response = await fetcher(rpc, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok === false) throw Error('RPC unavailable');
    const reply = await response.json();
    if (reply?.error || reply?.result == null) throw Error('No RPC result');
    return reply.result;
  };
}

async function chainObservation(receipt, offer, options) {
  const { rpc, fetch: fetcher = fetch } = options;
  const snapshot = rpc === 'snapshot';
  const window = { transaction: receipt.transaction, network: receipt.network };
  const source = !rpc ? 'offline' : snapshot ? 'snapshot' : URL.canParse(rpc) ? new URL(rpc).origin : 'invalid RPC';
  const record = (status, ok, detail, exhausted = false) => ({
    name: 'chain', ok, detail, status, source, window, exhausted,
    checkedAt: new Date().toISOString(),
  });
  if (!rpc) return record('unchecked', null, 'no --rpc given');
  if (!receipt.transaction) return record('unchecked', false, 'the receipt names no transaction');
  if (!['exact', 'upto'].includes(offer.scheme))
    return record('unchecked', null, 'unsupported settlement scheme');

  if (snapshot && !options.fetch) return record('unchecked', false, 'missing snapshot reader');
  const ask = chainReader(rpc, fetcher);
  try {
    const mined = await ask('eth_getTransactionReceipt', [receipt.transaction]);
    if (mined.transactionHash && !same(mined.transactionHash, receipt.transaction))
      return record('mismatch', false, 'RPC returned a different transaction');
    if (!['0x0', '0x1'].includes(mined.status) || !Array.isArray(mined.logs))
      return record('unavailable', false, 'incomplete transaction receipt');
    if (snapshot) window.block = options.snapshotBlock;
    if (mined.blockNumber != null) window.block = Number(mined.blockNumber);
    if (mined.status === '0x0') return record('mismatch', false, 'the transaction reverted', true);
    const seen = await checkSettlement({ ask, receipt, offer, mined });
    if (seen.unavailable) return record('unavailable', false, seen.unavailable);
    if (seen.problem) return record('mismatch', false, seen.problem, true);

    const detail = `${receipt.transaction} spent the nonce and paid ${receipt.amount}, by ${seen.how}`;
    if (snapshot) return record('matched', true, detail + ' · saved evidence only', true);
    if (!mined.transactionHash || !/^0x[0-9a-f]+$/i.test(mined.blockNumber) || !Number.isSafeInteger(window.block) || window.block < 0)
      return record('unavailable', false, 'missing transaction identity or block');
    const [network, tip] = await Promise.all([ask('eth_chainId', []), ask('eth_blockNumber', [])]);
    if (!/^0x[0-9a-f]+$/i.test(network) || !/^0x[0-9a-f]+$/i.test(tip))
      return record('unavailable', false, 'invalid network or chain height');
    if ('eip155:' + Number(network) !== receipt.network)
      return record('mismatch', false, 'RPC network differs from receipt');
    window.tip = Number(tip);
    if (!Number.isSafeInteger(window.tip) || window.tip < window.block)
      return record('unavailable', false, 'RPC tip does not cover the transfer block');
    return { ...record('confirmed', true, detail, true), confirmations: window.tip - window.block + 1 };
  } catch {
    return record('unavailable', false, 'RPC returned no usable evidence for this query');
  }
}

async function checkSettlement({ ask, receipt, offer, mined }) {
  const fromToken = mined.logs.filter((l) => same(l.address, receipt.asset));
  const moved = fromToken.some(
    (l) =>
      l.topics[0] === TRANSFER &&
      same(l.topics[1], topicOf(receipt.payer)) &&
      same(l.topics[2], topicOf(offer.payTo)) &&
      BigInt(l.data) === BigInt(receipt.amount),
  );
  const notMoved = { problem: 'the transaction did not move this amount from the payer to the payee' };

  const spent = fromToken.some(
    (l) =>
      l.topics[0] === AUTHORIZATION_USED &&
      same(l.topics[1], topicOf(receipt.payer)) &&
      same(l.topics[2], receipt.nonce),
  );
  if (offer.scheme === 'exact' && spent) return moved ? { how: 'the token’s log' } : notMoved;

  // No log names the nonce: Permit2 keeps it in a bitmap. The call does.
  const tx = await ask('eth_getTransactionByHash', [receipt.transaction]);
  if (!tx?.to || typeof tx.input !== 'string') return { unavailable: 'missing transaction data' };
  let call = permit2Call(tx, offer.scheme);
  let how = 'the call to x402’s Permit2 proxy';
  if (!PROXIES.some((p) => same(p.address, tx.to))) {
    // The settlement, if there is one, is inside another call: ask for the trace.
    const trace = await ask('debug_traceTransaction', [receipt.transaction, { tracer: 'callTracer' }]).catch(() => null);
    if (!trace) {
      return {
        unavailable:
          'no log names the nonce and the transaction is not a call to x402’s Permit2 proxy; if the settlement is inside a batch, this node gives no trace to read it from (debug_traceTransaction)',
      };
    }
    const inside = settlementsIn(trace).map((c) => permit2Call(c, offer.scheme));
    call =
      inside.find((c) => !c.problem && c.nonce === BigInt(receipt.nonce) && same(c.owner, receipt.payer)) ??
      inside.find((c) => !c.problem) ??
      inside[0] ?? { problem: 'the transaction did not spend this nonce for this payer on this token' };
    how = 'a call to x402’s Permit2 proxy inside the transaction, read from the trace';
  }
  if (call.problem) return call;
  if (!same(call.token, receipt.asset)) return { problem: 'the call settles another token' };
  if (!same(call.owner, receipt.payer)) return { problem: 'the call settles another payer’s permit' };
  if (!same(call.to, offer.payTo)) return { problem: 'the call pays another payee' };
  if (call.nonce !== BigInt(receipt.nonce)) return { problem: 'the call spends another nonce' };
  if (call.amount !== BigInt(receipt.amount)) return { problem: 'the call settles another amount' };
  if (call.permitted < call.amount) return { problem: 'the call settles more than the payer signed for' };
  const settled = mined.logs.some((l) => same(l.address, call.proxy) && l.topics[0] === call.event);
  if (!settled) return { problem: 'the proxy did not say it settled' };
  return moved ? { how } : notMoved;
}

/**
 * Every check with its outcome: `ok` true, false, or null for a check that
 * was not made, with the reason in `detail`. Optional onCompare receives
 * the exact comparison inputs for local inspection. Canonical JSON can
 * contain private tool data. Only opt in for evidence safe to display.
 */
export async function verify(bundle, options = {}) {
  const fetcher = options.fetch ?? fetch;
  const checks = [];
  const say = (name, ok, detail) => checks.push({ name, ok, ...(detail ? { detail } : {}) });
  // Derive the verdict and the optional explanation from the same operands.
  const matches = (metric, input, expected) => {
    const digest = sha256(input);
    const actual = metric === 'argumentsHash' ? 'sha256:' + digest : digest;
    const ok = actual === expected;
    options.onCompare?.({ metric, input, expected, actual, ok });
    return ok;
  };
  const offer = open(bundle.offer);
  const receipt = open(bundle.receipt);
  if (!offer || !receipt) {
    say('key', false, 'the offer or the receipt is not a compact JWS');
    return { ok: false, checks };
  }

  let did = bundle.did;
  const named = String(offer.header.kid ?? '').split('#')[0];
  if (!did && options.fetchDid && named.startsWith('did:web:')) {
    did = await (await fetcher(didUrl(named))).json();
  }
  const method = (did?.verificationMethod ?? []).find((m) => m.id === offer.header.kid);
  const keyProblem = !did
    ? 'no DID document: put it in the bundle as `did`, or pass --fetch-did'
    : !method
      ? 'the DID document does not list the key the offer names'
      : receipt.header.kid !== offer.header.kid
        ? 'offer and receipt name different keys'
        : did.id !== named
          ? 'the DID document is not the one the key names'
          : didOf(offer.payload.resourceUrl) !== named
            ? 'the key is not the one of the resource that was paid for'
            : null;
  say('key', !keyProblem, keyProblem ?? `${offer.header.kid}`);
  const jwk = method?.publicKeyJwk;

  for (const [name, document] of Object.entries({ offer, receipt })) {
    const valid = Boolean(jwk) && signedBy(document, jwk);
    say(name, valid, valid ? `the seller signed the ${name}` : `the ${name} signature did not verify`);
  }

  const o = offer.payload;
  const r = receipt.payload;
  const differs = ['termsHash', 'termsId', 'network', 'asset', 'resourceUrl'].filter(
    (k) => !same(o[k], r[k]),
  );
  const over = /^\d+$/.test(String(r.amount)) && /^\d+$/.test(String(o.amount))
    ? BigInt(r.amount) > BigInt(o.amount)
    : true;
  say(
    'same deal',
    !differs.length && !over,
    differs.length
      ? `offer and receipt differ in ${differs.join(', ')}`
      : over
        ? `charged ${r.amount}, offered ${o.amount}`
        : `charged ${r.amount} of at most ${o.amount} to ${o.payTo}`,
  );

  if (bundle.terms) {
    const validTerms = matches('termsHash', canonical(bundle.terms), o.termsHash);
    const hasArguments = bundle.arguments !== undefined;
    const asCalled = !hasArguments ||
      matches('argumentsHash', canonical(bundle.arguments), bundle.terms.argumentsHash);
    say(
      'terms',
      validTerms && asCalled,
      !validTerms
        ? 'these terms are not the ones the offer names'
        : !asCalled
          ? 'these arguments are not the ones the terms name'
          : `${bundle.terms.tool}, ${bundle.terms.argumentsHash}${hasArguments ? ', which is these arguments' : ' (no arguments in the bundle)'}`,
    );
  } else say('terms', null, 'no terms in the bundle');

  const nonce = receiptNonce(r);
  const bound = nonce !== null && same(nonce, r.nonce);
  say(
    'payer',
    bound,
    bound
      ? `the payer signed nonce ${r.nonce}, which is these terms and this key`
      : 'the payment’s nonce does not name these terms: the payer signed the money only',
  );

  if (r.outcome === 'not_executed') {
    const conflict = Object.hasOwn(r, 'resultHash') || Object.hasOwn(bundle, 'result');
    say(
      'answer',
      !conflict,
      conflict ? 'not_executed conflicts with result or resultHash' : 'no answer or resultHash, as required',
    );
  } else if (r.unattested) {
    // The seller ran the call, was paid and signed that it names no answer:
    // the result's text is one no hash can name (see strictParse).
    const conflict = Object.hasOwn(r, 'resultHash');
    say(
      'answer',
      conflict ? false : null,
      conflict
        ? 'unattested conflicts with resultHash'
        : `the seller did not attest the answer: ${r.unattested}`,
    );
  } else if (options.refusedText) {
    say('answer', false, `the bundle cannot be hashed and the receipt names an answer: ${options.refusedText}`);
  } else if (bundle.result) {
    const validResult = matches('resultHash', canonicalResult(bundle.result), r.resultHash);
    say(
      'answer',
      validResult,
      validResult ? `sha-256 ${r.resultHash}` : 'this is not the answer the receipt names',
    );
  } else say('answer', null, 'no result in the bundle');

  checks.push(await chainObservation(r, o, options));

  return { ok: checks.every((c) => c.ok !== false), checks, offer: o, receipt: r };
}

// Verification can succeed for a paid call that never ran. Never present
// an unverified receipt as the outcome, or infer delivery from a payment.
export function receiptSummary(report) {
  if (!report.ok) {
    const failures = report.checks.filter(check => check.ok === false);
    if (failures.length === 1 && failures[0].status === 'unavailable')
      return 'Settlement unverified. The RPC returned no usable evidence.';
    return 'Receipt outcome unverified. Evidence checks failed.';
  }
  const { outcome, reason } = report.receipt;
  if (outcome === 'not_executed') {
    const why = reason === 'paid_after_validUntil' ? ' (paid_after_validUntil)' : '';
    return `Receipt outcome  not_executed${why}. No tool run. Reconcile payment before retrying.`;
  }
  const label = outcome === 'executed' ? 'executed' : outcome === undefined ? 'unspecified' : 'unrecognized';
  const checked = report.checks.some(c => c.name === 'answer' && c.ok === true);
  const unattested = report.receipt?.unattested;
  return `Receipt outcome  ${label}. ${checked ? 'Answer matches the receipt.' : unattested ? `Answer not attested by the seller (${unattested}).` : 'Answer unavailable for verification.'}`;
}

async function main(argv) {
  const file = argv.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('usage: node verify/paid-call.mjs bundle.json [--rpc URL] [--fetch-did]');
    process.exit(2);
  }
  const rpc = argv.includes('--rpc') ? argv[argv.indexOf('--rpc') + 1] : undefined;
  if (argv.includes('--rpc') && (!URL.canParse(rpc) || !['http:', 'https:'].includes(new URL(rpc).protocol))) {
    console.error('--rpc requires an HTTP or HTTPS URL');
    process.exit(2);
  }
  // A bundle whose text cannot be hashed is still read: its receipt may say
  // the answer is unattested, which is the one case where that is honest.
  const text = readFileSync(file, 'utf8');
  let bundle;
  let refusedText;
  try {
    bundle = strictParse(text);
  } catch (error) {
    refusedText = error.message;
    try {
      bundle = JSON.parse(text);
    } catch {
      console.error(`${file}: ${error.message}`);
      process.exit(2);
    }
  }
  const outcome = await verify(bundle, { rpc, fetchDid: argv.includes('--fetch-did'), refusedText });
  console.log(receiptSummary(outcome));
  const chain = outcome.checks.find(c => c.name === 'chain');
  if (chain) {
    console.log('Chain evidence  ' + chain.status + '  ·  ' + chain.source + '  ·  ' + chain.checkedAt);
    console.log('Query  ' + JSON.stringify(chain.window) + '  ·  exhausted=' + chain.exhausted);
    if (chain.confirmations != null) console.log('Confirmations  ' + chain.confirmations);
  }
  for (const c of outcome.checks) {
    const mark = c.ok === true ? 'ok  ' : c.ok === false ? 'FAIL' : 'skip';
    console.log(`${mark}  ${c.name.padEnd(10)} ${c.detail ?? ''}`);
  }
  const skipped = outcome.checks.filter((c) => c.ok === null).map((c) => c.name);
  console.log(
    outcome.ok
      ? `\nEvidence checks passed.${skipped.length ? ` Not checked: ${skipped.join(', ')}.` : ''}`
      : '\nNot proven.',
  );
  process.exit(outcome.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
