import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { boundNonce } from '../verify/paid-call.mjs';
import { captureMessage, paid } from './protocol.mjs';

// Change the logical purchase key in BOTH envelopes. If only one changed,
// Billing could reject inconsistent identifiers without checking the nonce.
// Run before repricing so even the current terms still match the signature.
/** @returns {Promise<import('./trace.mjs').Step<'nonce'>>} */
export async function probeNonce(rig, { authorization, balance }) {
  const copy = structuredClone(authorization.meta);
  const terms = copy[paid];
  const payment = copy['x402/payment'];
  const identifier = payment.extensions['payment-identifier'].info;
  const key = terms.operationKey;
  assert.equal(identifier.id, key);
  const newKey = 'call_' + randomBytes(16).toString('hex');
  terms.operationKey = newKey;
  identifier.id = newKey;
  const request = rig.request(copy);
  const nonce = payment.payload.authorization.nonce;
  const required = boundNonce(terms.termsHash, newKey);
  assert.equal(nonce, boundNonce(terms.termsHash, key));
  assert.notEqual(nonce, required);
  assert.deepEqual(request.params._meta['x402/payment'].payload, authorization.meta['x402/payment'].payload);

  const response = await rig.dispatch(request);
  assert.equal(response.error?.data?.reason, 'invalid_payment');
  assert.match(response.error.data.detail, /nonce.*terms.*key/);
  assert.deepEqual(rig.counts, { signatures: 1, executions: 1, submissions: 1 });
  assert.equal(await rig.balance(), balance);

  return {
    name: 'nonce',
    rpcId: request.id,
    operationKey: key,
    newKey,
    nonce,
    required,
    hash: terms.termsHash,
    balance,
    amount: payment.payload.authorization.value,
    code: response.error.code,
    reason: response.error.data.reason,
    detail: response.error.data.detail,
    counts: { ...rig.counts },
    wire: [
      ['Host → Paid MCP server · new purchase key, original signed nonce', captureMessage(request)],
      ['Paid MCP server → Host · nonce mismatch', response],
    ],
  };
}
