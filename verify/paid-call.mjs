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
 *   5. terms      `terms` hashes to the `termsHash` both name (if given)
 *   6. payer      the payment's nonce is SHA-256(JCS({idempotencyKey, termsHash})):
 *                 the payer's own signature covers these terms
 *   7. answer     `result` hashes to the receipt's `resultHash` (if given)
 *   8. chain      with --rpc: the transaction spent that nonce for that payer
 *                 on that token, and moved the amount to the payee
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

/** RFC 8785 for values parsed from JSON. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

export const boundNonce = (termsHash, idempotencyKey) =>
  `0x${sha256(canonical({ idempotencyKey, termsHash }))}`;

/** The result as the seller's tool gave it: without the two members the gateway adds. */
export function resultHash(result) {
  const { _meta, ...rest } = result;
  const kept = Object.entries(_meta && typeof _meta === 'object' ? _meta : {}).filter(
    ([k]) => k !== PAID_CALLS && k !== X402_RESPONSE,
  );
  return sha256(canonical(kept.length ? { ...rest, _meta: Object.fromEntries(kept) } : rest));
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

async function onChain(rpc, receipt, offer, fetcher) {
  const answer = await fetcher(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_getTransactionReceipt',
      params: [receipt.transaction],
    }),
  });
  const mined = (await answer.json()).result;
  if (!mined) return 'the chain does not know this transaction';
  if (mined.status !== '0x1') return 'the transaction reverted';
  const fromToken = mined.logs.filter((l) => same(l.address, receipt.asset));
  const spent = fromToken.some(
    (l) =>
      l.topics[0] === AUTHORIZATION_USED &&
      same(l.topics[1], topicOf(receipt.payer)) &&
      same(l.topics[2], receipt.nonce),
  );
  if (!spent) return 'the transaction did not spend this nonce for this payer on this token';
  const moved = fromToken.some(
    (l) =>
      l.topics[0] === TRANSFER &&
      same(l.topics[1], topicOf(receipt.payer)) &&
      same(l.topics[2], topicOf(offer.payTo)) &&
      BigInt(l.data) === BigInt(receipt.amount),
  );
  return moved ? null : 'the transaction did not move this amount from the payer to the payee';
}

/**
 * Every check with its outcome: `ok` true, false, or null for a check that
 * was not made, with the reason in `detail`.
 */
export async function verify(bundle, options = {}) {
  const fetcher = options.fetch ?? fetch;
  const checks = [];
  const say = (name, ok, detail) => checks.push({ name, ok, ...(detail ? { detail } : {}) });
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

  say('offer', Boolean(jwk) && signedBy(offer, jwk), 'the seller signed the offer');
  say('receipt', Boolean(jwk) && signedBy(receipt, jwk), 'the seller signed the receipt');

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
    const hash = sha256(canonical(bundle.terms));
    say(
      'terms',
      hash === o.termsHash,
      hash === o.termsHash
        ? `${bundle.terms.tool}, ${bundle.terms.argumentsHash}`
        : 'these terms are not the ones the offer names',
    );
  } else say('terms', null, 'no terms in the bundle');

  const nonce = boundNonce(r.termsHash, r.idempotencyKey);
  say(
    'payer',
    same(nonce, r.nonce),
    same(nonce, r.nonce)
      ? `the payer signed nonce ${r.nonce}, which is these terms and this key`
      : 'the payment’s nonce does not name these terms: the payer signed the money only',
  );

  if (bundle.result) {
    const hash = resultHash(bundle.result);
    say(
      'answer',
      hash === r.resultHash,
      hash === r.resultHash ? `sha-256 ${hash}` : 'this is not the answer the receipt names',
    );
  } else say('answer', null, 'no result in the bundle');

  if (!options.rpc) say('chain', null, 'no --rpc given');
  else if (!r.transaction) say('chain', false, 'the receipt names no transaction');
  else if (o.scheme !== 'exact') {
    say('chain', null, `not implemented for the ${o.scheme} scheme: Permit2 emits no event for a nonce`);
  } else {
    const problem = await onChain(options.rpc, r, o, fetcher).catch((e) => `the node failed: ${e.message}`);
    say('chain', !problem, problem ?? `${r.transaction} spent the nonce and paid ${r.amount}`);
  }

  return { ok: checks.every((c) => c.ok !== false), checks, offer: o, receipt: r };
}

async function main(argv) {
  const file = argv.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('usage: node verify/paid-call.mjs bundle.json [--rpc URL] [--fetch-did]');
    process.exit(2);
  }
  const rpc = argv.includes('--rpc') ? argv[argv.indexOf('--rpc') + 1] : undefined;
  const bundle = JSON.parse(readFileSync(file, 'utf8'));
  const outcome = await verify(bundle, { rpc, fetchDid: argv.includes('--fetch-did') });
  for (const c of outcome.checks) {
    const mark = c.ok === true ? 'ok  ' : c.ok === false ? 'FAIL' : 'skip';
    console.log(`${mark}  ${c.name.padEnd(10)} ${c.detail ?? ''}`);
  }
  const skipped = outcome.checks.filter((c) => c.ok === null).map((c) => c.name);
  console.log(
    outcome.ok
      ? `\nEvery check made has passed.${skipped.length ? ` Not checked: ${skipped.join(', ')}.` : ''}`
      : '\nNot proven.',
  );
  process.exit(outcome.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2));
