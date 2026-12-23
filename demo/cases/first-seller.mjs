// An isolated local seller. Return only the two simulated storage rows and
// observer evidence. No wallet signing material or payment proof is exported.
import { readFileSync } from 'node:fs';
import { prepareBilling } from '../runtime.mjs';
import { createRig } from '../billing.mjs';
import { receiptHash } from '../verify-recovery.mjs';
import { prepare, proof, statement } from './evidence.mjs';
import { loseReply } from '../delivery.mjs';
import assert from 'node:assert/strict';

const rig = await createRig(prepareBilling(), { testSeal: readFileSync(0, 'utf8') });
try {
  const p = await prepare(rig);
  const { first } = await loseReply(rig, p.meta);
  const receipt = await proof(rig, p, first);
  const [claim] = await rig.confirmed();
  assert.equal(claim.txHash, receipt.transaction);
  const key = { mcpServerId: rig.server.id, userId: 'demo', operationKey: p.operationKey };
  const kept = await rig.store.mcpKeptAnswer.findUnique({ where: { mcpServerId_userId_operationKey: key } });
  assert.ok(kept.sealed);
  process.stdout.write(
    JSON.stringify({
      pid: process.pid,
      claim,
      kept,
      counts: rig.counts,
      balance: await rig.balance(),
      receipt: receiptHash(statement(first).receipt.signature),
      resultHash: receipt.resultHash,
    }),
  );
} finally {
  await rig.ledger.close();
}
