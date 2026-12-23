// Negative control only. Each worker reads the same initial approval.
// It incorrectly relies on that earlier observation when reserving, even
// though the other worker may already have committed a key for this task.
import assert from 'node:assert/strict';
import { readState, update } from '../held-journal.mjs';
import { reserve } from '../held-store.mjs';

const [dir, , actor] = process.argv.slice(2);
const initial = readState(dir).instruction;
assert.equal(initial.status, 'held');
let decision;
process.on('message', message => {
  if (message === 'go' && !decision) {
    const send = update(dir, state => {
      const { instruction } = state;
      assert.ok(instruction.allowed.includes(actor));
      assert.deepEqual(instruction.evidence, { source: 'user', intent: 'independent' });
      assert.equal(instruction.approvedTermsHash, initial.approvedTermsHash);
      // Deliberate omission: no check for an existing claim inside this commit.
      const job = structuredClone(initial);
      if (!reserve(state, job, actor)) return false;
      const index = state.jobs.push(job) - 1;
      state.instruction.status = 'pending';
      state.instruction.operationKey = job.operationKey;
      decision = { pid: process.pid, job, index };
      return true;
    });
    assert.ok(send);
    process.send({ ...decision, send });
  } else if (message === 'signed' && decision) {
    process.send({ submit: decision.job.operationKey });
  }
});
process.send({ ready: initial.status });
