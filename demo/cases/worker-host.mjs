import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boundNonce } from '../../verify/paid-call.mjs';
import { readState } from '../held-store.mjs';
import { proof, statement } from './evidence.mjs';

function worker(dir, actor, index, entry) {
  const child = fork(entry, [dir, 'resume', actor, String(index)], {
    execArgv: [],
  });
  const exited = once(child, 'exit');
  function receive() {
    return once(child, 'message', { signal: AbortSignal.timeout(5000) }).then(([message]) => message);
  }
  const ready = receive();
  return {
    ready,
    async go() {
      const decision = receive();
      child.send('go');
      return decision;
    },
    async submit(rig, payment) {
      const command = receive();
      child.send('signed');
      assert.equal((await command).submit, payment.operationKey);
      return rig.call(payment.meta);
    },
    async stop() {
      if (child.connected) child.disconnect();
      await exited;
    },
    async crash() {
      child.kill('SIGKILL');
      assert.equal((await exited)[1], 'SIGKILL');
    },
  };
}

export async function exercise(run, entry = new URL('../held-client.mjs', import.meta.url)) {
  const dir = mkdtempSync(join(tmpdir(), 'user-wallet-'));
  const clients = [];
  function start(actor, index) {
    const client = worker(dir, actor, index, entry);
    clients.push(client);
    return client;
  }
  try {
    return await run(dir, start);
  } finally {
    await Promise.all(clients.map(client => client.stop()));
    rmSync(dir, { recursive: true, force: true });
  }
}

export function approval(quote, allowed) {
  return {
    status: 'held',
    allowed,
    evidence: { source: 'user', intent: 'independent' },
    fee: quote.terms.amount,
    approvedTermsHash: quote.hash,
  };
}

// The wallet and seller stay alive when a requesting worker dies.
// Read back the committed instruction before touching the test signer.
export async function sign(rig, dir, request) {
  const { index, identity, quote, decision } = request;
  const job = readState(dir).jobs[index];
  assert.ok(decision.send);
  assert.deepEqual(job, decision.job);
  assert.equal(job.status, 'pending');
  assert.equal(job.actor, identity.agentDid);
  assert.equal(job.approvedTermsHash, quote.hash);
  assert.equal(job.fee, quote.terms.amount);
  const payment = await rig.authorize(quote, { operationKey: job.operationKey, identity });
  assert.equal(payment.auth.from.toLowerCase(), rig.account.address.toLowerCase());
  return payment;
}

export async function validateAnswer(rig, quote, job, reply) {
  const { operationKey, approvedTermsHash, fee } = job;
  assert.equal(reply.outcome, 'occurred');
  assert.equal(reply.receipt, statement({ result: reply.savedResult }).receipt.signature);
  const auth = { nonce: boundNonce(approvedTermsHash, operationKey), value: fee };
  await proof(rig, { quote, operationKey, auth }, { result: reply.savedResult });
}
