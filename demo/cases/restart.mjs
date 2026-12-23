import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRig } from '../billing.mjs';
import { receiptHash } from '../verify-recovery.mjs';
import { resultHash } from '../../verify/paid-call.mjs';
import { lookup } from './evidence.mjs';

// A real process boundary with a simulated persistent store. The two local
// gateway instances share a disposable sealing key for this case only.
export async function restartSeller(root) {
  const testSeal = randomBytes(32).toString('base64');
  const writer = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('./first-seller.mjs', import.meta.url))],
    {
      encoding: 'utf8',
      input: testSeal,
      timeout: 90000,
    },
  );
  if (writer.error) throw writer.error;
  assert.equal(writer.status, 0, 'First seller did not complete its purchase');
  const first = JSON.parse(writer.stdout);
  assert.notEqual(first.pid, process.pid);
  assert.deepEqual(first.counts, { signatures: 1, executions: 1, submissions: 1 });
  assert.equal(first.balance, '980000');
  const second = await createRig(root, { testSeal });
  try {
    const { claim, kept } = first;
    const payment = await second.store.x402Payment.create({ data: claim });
    assert.equal(payment.status, 'mined');
    assert.equal(String(claim.settledRaw), '20000');
    const { mcpServerId, userId, operationKey } = kept;
    await second.store.mcpKeptAnswer.upsert({
      where: { mcpServerId_userId_operationKey: { mcpServerId, userId, operationKey } },
      create: kept,
      update: {},
    });
    const answer = await lookup(second, operationKey);
    assert.equal(answer.outcome, 'occurred');
    assert.equal(answer.answer, 'available');
    assert.equal(receiptHash(answer.receipt), first.receipt);
    assert.equal(resultHash(answer.savedResult), first.resultHash);
    assert.deepEqual(second.counts, { signatures: 0, executions: 0, submissions: 0 });
    return {
      observed: 'Restarted server recovered the same receipt.',
      counts: first.counts,
      mined: 1,
      balance: first.balance,
      charged: claim.settledRaw,
      facts: [
        ['Seller process', first.pid + ' → ' + process.pid + ' · first process exited'],
        ['Test storage', 'Mined payment + sealed answer restored.'],
        ['Lookup', 'Receipt and result hashes match.'],
        ['New process', 'Zero signatures, tool runs and transfers.'],
      ],
      action: 'Reuse the original key after a seller restart.',
    };
  } finally {
    await second.ledger.close();
  }
}
