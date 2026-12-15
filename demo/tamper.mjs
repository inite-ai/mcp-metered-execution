import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonical, verify } from '../verify/paid-call.mjs';

const otherInvoice = 'INV-1043';

// Each copy starts with the same recovered purchase. No test is allowed
// to inherit another test's failure or to send a new tool request.
export const challenges = /** @type {const} */ ({
  invoiceId: {
    title: 'Was a different invoice queried?',
    what: 'Change the invoice ID in the saved tool request.',
    why: 'Someone could claim the buyer paid to look up a different invoice.',
    field: 'arguments.invoiceId',
    check: 'terms',
    kept: 'Original terms and signed offer',
    outcome: 'The new ID fails the hash check. This sale covers INV-1042 only.',
    change: ({ before }) => {
      assert.equal(before, 'INV-1042');
      return otherInvoice;
    },
  },
  argumentsHash: {
    title: 'What if we fix the hash too?',
    what: 'Change the invoice ID again and recalculate its argumentsHash.',
    why: 'The new ID now matches its hash. Can the copy pass as genuine?',
    field: 'terms.argumentsHash',
    check: 'terms',
    kept: 'Original offer signed by the seller',
    outcome: 'The arguments match. The edited terms fail the signed offer check.',
    change: ({ trial }) => {
      trial.arguments.invoiceId = otherInvoice;
      return 'sha256:' + digest(trial.arguments);
    },
  },
  payee: {
    title: 'Who was meant to receive the fee?',
    what: 'Replace the seller’s payout address with the buyer’s address.',
    why: 'Could an edited export convince an auditor of a different payee?',
    field: 'terms.payee',
    check: 'terms',
    kept: 'Signed offer and transaction ID',
    outcome: 'The signed offer covers the original payout address only.',
    change: ({ proof }) => proof.payer,
  },
  price: {
    title: 'Can the seller rewrite an old price?',
    what: 'Put the new catalogue fee into the earlier purchase record.',
    why: 'A later quote could make a past overcharge look legitimate.',
    field: 'terms.amount',
    check: 'terms',
    kept: 'Original signed offer and receipt',
    outcome: 'The higher price fails the original offer check. No extra debit.',
    change: ({ newPrice }) => newPrice,
  },
  answer: {
    title: 'Can the invoice look paid?',
    what: 'Set the machine-readable debt to zero. Leave the text intact.',
    why: 'An agent reading only structuredContent could close an open invoice.',
    field: 'result.structuredContent.amountDue',
    check: 'answer',
    kept: 'Original resultHash in the signed receipt',
    outcome: 'The payment still matches. The receipt exposes the false zero.',
    change: ({ before }) => {
      assert.equal(before, '15.00');
      return '0.00';
    },
  },
  signature: {
    title: 'Can we trust a damaged receipt?',
    what: 'Flip the last bit of the first byte of the receipt signature.',
    why: 'The transaction and answer can look right on a forged receipt.',
    field: 'receipt',
    check: 'receipt',
    kept: 'Seller public key from the bundled DID document',
    outcome: 'The copy fails signature verification even with the same payload.',
    change: ({ before }) => {
      const [header, payload, signature] = before.split('.');
      const bytes = Buffer.from(signature, 'base64url');
      bytes[0] ^= 1;
      return [header, payload, bytes.toString('base64url')].join('.');
    },
  },
});

/** @typedef {keyof typeof challenges} Challenge */
/** @type {Challenge[]} */
export const challengeNames = /** @type {Challenge[]} */ (Object.keys(challenges));

/** @template T
 * @param {(spec:typeof challenges[Challenge])=>T} build
 * @returns {Record<Challenge,T>} */
export function forChallenges(build) {
  return /** @type {Record<Challenge,T>} */ (
    Object.fromEntries(challengeNames.map(name => [name, build(challenges[name])]))
  );
}

// Compare the digest computed over the changed data with the commitment
// checked on the original bundle. Never trust hashes supplied by the copy.
function digest(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
// Keep the verifier's canonical inputs and decisions. In particular, a
// single "terms" failure can mean two different comparisons failed.
async function inspectProof(bundle) {
  const comparisons = [];
  const verdict = await verify(bundle, { onCompare: row => comparisons.push(row) });
  return { ...verdict, comparisons };
}

function rejection(original, trial, check) {
  const failed = trial.comparisons.filter(row => !row.ok);
  if (check === 'receipt') {
    assert.equal(failed.length, 0);
    return { metric: 'Ed25519 signature', expected: 'VALID', actual: 'INVALID' };
  }
  assert.equal(failed.length, 1);
  const [{ metric, expected, actual }] = failed;
  const baseline = original.comparisons.find(row => row.metric === metric);
  assert.equal(baseline.actual, expected);
  return { metric, expected, actual };
}

export async function testChanges(bundle, { proof, show, newPrice }) {
  const original = await inspectProof(bundle);
  assert.ok(original.ok);
  for (const name of challengeNames) {
    const { field, change, check } = challenges[name];
    const trial = structuredClone(bundle);
    const path = field.split('.');
    const key = path.pop();
    const target = path.reduce((node, part) => node[part], trial);
    const before = target[key];
    const after = change({ before, trial, proof, newPrice });
    assert.notEqual(before, after);
    target[key] = after;
    const verdict = await inspectProof(trial);
    const failure = verdict.checks.find(item => item.name === check);
    assert.ok(!verdict.ok && failure?.ok === false, 'Expected rejection at ' + check + ' for ' + field);
    // A second failure could hide why this copy was rejected. Chain access is
    // intentionally absent on the offline copies, even during a fork run.
    assert.deepEqual(
      verdict.checks.filter(item => item.ok === false).map(item => item.name),
      [check],
    );
    const passed = verdict.checks.filter(item => item.ok === true).map(item => item.name);
    const comparison = rejection(original, verdict, check);
    assert.notEqual(comparison.expected, comparison.actual);
    // Present the affected signature segment, never a whole compact receipt.
    const display = value => (name === 'signature' ? value.split('.')[2] : value);
    await show({
      name,
      field: name === 'signature' ? 'receipt.signature' : field,
      passed,
      checks: verdict.checks.filter(row => row.ok !== null).map(row => ({ name: row.name, ok: row.ok })),
      comparisons: verdict.comparisons.map(row => {
        const baseline = original.comparisons.find(old => old.metric === row.metric);
        return { ...row, originalInput: baseline.input, originalHash: baseline.actual };
      }),
      sellerKey: verdict.checks.find(row => row.name === 'key').detail,
      trialInvoiceId: trial.arguments.invoiceId,
      tool: proof.tool,
      invoiceId: proof.args.invoiceId,
      amount: proof.amount,
      ...comparison,
      before: display(before),
      after: display(after),
      check,
      reason: failure.detail,
      tx: bundle.result._meta['ai.inite/paid-calls'].settlement.transaction,
    });
  }
}
