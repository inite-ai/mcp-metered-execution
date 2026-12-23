import assert from 'node:assert/strict';
import { paid } from '../protocol.mjs';
import { checkObservation, lookupParams, outcomeMethod } from '../operation.mjs';
import { verify, resultHash } from '../../verify/paid-call.mjs';

/** @typedef {Awaited<ReturnType<typeof import('../billing.mjs').createRig>>} Rig
 * @typedef {[label: string, value: string]} Fact
 * @typedef {{observed:string, facts:Fact[], action:string, limitation?:string}} Report
 * @typedef {{name:string, expected:string, run:(rig:Rig)=>Promise<Report>,
 *   options?:Parameters<typeof import('../billing.mjs').createRig>[1]}} Scenario
 * @typedef {[signatures:number, calls:number, submissions:number, mined:number, expectedCharge?:bigint]} Totals
 */

export const statement = reply => reply.result._meta[paid];
export const tag = value => value.replace(/^call_|^0x/, '').slice(0, 8);

export async function prepare(rig, tool = rig.tool) {
  const quote = await rig.quote(rig.request({}, tool));
  const payment = await rig.authorize(quote);
  return { quote, ...payment };
}

export async function lookup(rig, key) {
  const request = rig.rpc(outcomeMethod, lookupParams(key));
  const reply = await rig.dispatch(request);
  assert.equal(reply.id, request.id);
  assert.ok(reply.result, 'No lookup result');
  checkObservation(reply.result, key);
  return reply.result;
}

export function unknown(reply) {
  const { observation, ...result } = reply;
  assert.ok(observation);
  assert.deepEqual(result, { resultType: 'complete', outcome: 'unknown' }, 'Unexpected lookup evidence');
}

// Inspect the original signed result independently of any later lookup.
export async function proof(rig, purchase, reply) {
  const charge = statement(reply);
  const verified = await verify({
    did: rig.did,
    offer: purchase.quote.offer,
    terms: purchase.quote.terms,
    arguments: purchase.quote.request.params.arguments,
    receipt: charge.receipt.signature,
    result: reply.result,
  });
  assert.ok(verified.ok, 'Invalid receipt or result');
  const { receipt } = verified;
  assert.equal(receipt.operationKey, purchase.operationKey);
  assert.equal(receipt.nonce, purchase.auth.nonce);
  assert.equal(receipt.amount, purchase.auth.value);
  assert.equal(receipt.transaction, charge.settlement.transaction);
  return receipt;
}

export function recovered(first, answer) {
  assert.equal(answer.outcome, 'occurred');
  assert.equal(answer.answer, 'available');
  assert.equal(answer.receipt, statement(first).receipt.signature);
  assert.equal(answer.savedResult._meta[paid].receipt.signature, answer.receipt);
  assert.equal(resultHash(answer.savedResult), resultHash(first.result));
  assert.equal(answer.savedResult._meta[paid].replayed, true);
}

// A send is not necessarily a charge. Count mined transfers separately and
// reconcile their total against the worker's local wallet.
/** @param {Rig} rig @param {Totals} totals @param {Report} report */
export async function finish(rig, totals, report) {
  const [signatures, executions, submissions, mined, expectedCharge = BigInt(mined) * 20000n] = totals;
  assert.deepEqual(rig.counts, { signatures, executions, submissions }, 'Unexpected side effects');
  const rows = await rig.confirmed();
  assert.equal(rows.length, mined, 'Unexpected confirmed transfer count');
  assert.equal(new Set(rows.map(row => row.txHash)).size, mined);
  const charged = rows.reduce((n, row) => n + BigInt(row.settledRaw), 0n);
  assert.equal(charged, expectedCharge, 'Confirmed total differs from approved fees');
  const balance = await rig.balance();
  assert.equal(BigInt(balance) + charged, rig.openingBalance, 'Unreconciled ledger');
  return { ...report, counts: { ...rig.counts }, mined, charged: String(charged), balance };
}
