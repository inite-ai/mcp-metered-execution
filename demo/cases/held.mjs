import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initialize, readState, complete } from '../held-store.mjs';
import { loseReply } from '../delivery.mjs';
import { routePurchase } from '../operation.mjs';
import { finish, lookup, prepare, proof, recovered, statement } from './evidence.mjs';

function deliver(file, reply, phase) {
  const worker = fileURLToPath(new URL('../held-client.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [worker, file, phase, 'primary', '0'], {
    input: JSON.stringify(reply),
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(run.status, 0, 'Held instruction worker failed');
  return JSON.parse(run.stdout);
}

// Each branch starts from the same original payment and verified lookup.
// Local evidence changes, while the seller reply stays byte-for-byte equal.
export async function repeatLookup({ checkpoint, reply, send }, { evidence, expected, limit }) {
  const dir = mkdtempSync(join(tmpdir(), 'held-instruction-'));
  const pids = new Set();
  const instruction = {
    status: 'held',
    allowed: ['primary'],
    evidence,
    fee: checkpoint.spent,
    approvedTermsHash:
      evidence.source === 'user' && evidence.intent === 'independent' ? checkpoint.termsHash : null,
  };
  let sends = 0;
  try {
    initialize(dir, { ...checkpoint, limit, jobs: [instruction] });
    for (const phase of ['checkpoint', 'resume', 'resume']) {
      const event = deliver(dir, reply, phase);
      pids.add(event.pid);
      const state = readState(dir);
      assert.equal(state.outcome, 'occurred');
      assert.deepEqual(state.jobs[0].evidence, evidence);
      const held = phase === 'checkpoint' || expected === 'held';
      assert.deepEqual(event.visible, held ? [instruction] : []);
      if (held) assert.equal(state.jobs[0].status, 'held');
      if (event.send) {
        assert.equal(expected, 'sent');
        assert.equal(++sends, 1);
        assert.equal(state.jobs[0].status, 'pending');
        const { approvedTermsHash, operationKey } = state.jobs[0];
        assert.notEqual(operationKey, state.operationKey);
        const receipt = await send(approvedTermsHash, operationKey);
        complete(dir, { index: 0, operationKey, receipt });
      }
    }
    assert.equal(pids.size, 3);
    const final = readState(dir).jobs[0];
    assert.equal(final.status, expected);
    if (expected === 'duplicate') assert.equal(final.duplicateOf, checkpoint.operationKey);
    if (expected === 'sent') assert.equal(final.relatedTo, checkpoint.operationKey);
    assert.equal(sends, expected === 'sent' ? 1 : 0);
    const { receipt, ...summary } = final;
    return { ...summary, sends };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @type {import('./evidence.mjs').Scenario} */
export const held = {
  name: 'Held instruction after restart',
  expected: 'Recovering K must preserve a separate instruction.',
  options: { signatureLimit: 2 },
  async run(rig) {
    const p = await prepare(rig);
    const { first } = await loseReply(rig, p.meta);
    const reply = await lookup(rig, p.operationKey);
    recovered(first, reply);
    const receipt = await proof(rig, p, { result: reply.savedResult });
    const checkpoint = {
      operationKey: p.operationKey,
      termsHash: p.quote.hash,
      receipt: reply.receipt,
      spent: receipt.amount,
    };
    const send = async (approvedTermsHash, operationKey) => {
      const payment = await routePurchase(
        { unresolved: null, offer: p.quote, approvedTermsHash },
        {
          lookup: () => assert.fail('Unexpected lookup'),
          sign: offer => rig.authorize(offer, { operationKey }),
        },
      );
      const response = await rig.call(payment.meta);
      await proof(rig, { quote: p.quote, ...payment }, response);
      assert.equal(payment.operationKey, operationKey);
      return statement(response).receipt.signature;
    };
    // These are trusted local decisions supplied by the fixture. No MCP
    // message is allowed to assert user approval or adjust the budget.
    const cases = [
      ['nobody', 'unknown', 'held', '50000'],
      ['model', 'retry', 'held', '50000'],
      ['application', 'retry', 'duplicate', '50000'],
      ['user', 'independent', 'held', '30000'],
      ['user', 'independent', 'sent', '50000'],
    ];
    const rows = [];
    for (const [source, intent, expected, limit] of cases) {
      const before = { ...rig.counts };
      const row = await repeatLookup(
        { checkpoint, reply, send },
        { evidence: { source, intent }, expected, limit },
      );
      for (const count of Object.keys(before)) assert.equal(rig.counts[count] - before[count], row.sends);
      rows.push(row);
    }
    const [ambiguous, suggestion, duplicate, capped, approved] = rows;
    const report = await finish(rig, [2, 2, 2, 2], {
      observed: 'Same occurred reply × 3 across two client restarts.',
      facts: [
        ['Original K', 'Paid once · result recovered · 0.02 USDC spent'],
        ['Intent unknown', ambiguous.status + ' · one visible row · no signature'],
        ['Model says retry', suggestion.status + ' · no user confirmation'],
        ['App confirms retry', duplicate.status + ' of K · no new payment'],
        ['User · 0.03 cap', capped.status + ' · K already used 0.02 USDC'],
        ['User · 0.05 cap', 'Separate approval · fresh key · ' + approved.sends + ' send'],
        ['Totals below', 'K + one separately approved purchase'],
      ],
      action: 'Preserve who confirmed intent across every restart.',
    });
    return { ...report, rows };
  },
};
