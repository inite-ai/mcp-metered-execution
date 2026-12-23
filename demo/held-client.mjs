import { readFileSync } from 'node:fs';
import { checkObservation } from './operation.mjs';
import { claim, readJob, readState } from './held-store.mjs';

const [dir, phase, actor, slot] = process.argv.slice(2);
const index = Number(slot);
const scope = { index, actor };
function resume() {
  const won = claim(dir, { phase, actor, index });
  const job = readJob(dir, scope);
  const send = won && phase === 'resume' && job.status === 'pending';
  return { pid: process.pid, send, job, visible: job.status === 'held' ? [job] : [] };
}

if (process.send) {
  // Each contender has read the same snapshot before the host opens the gate.
  let decision;
  process.on('message', message => {
    if (message === 'go' && !decision) {
      decision = resume();
      process.send(decision);
    } else if (message === 'signed' && decision?.send) {
      // The broker holds the signed payload. Ask it to submit this key.
      process.send({ submit: decision.job.operationKey });
    }
  });
  process.send({ ready: readJob(dir, scope).status });
} else {
  const state = readState(dir);
  const reply = JSON.parse(readFileSync(0, 'utf8'));
  checkObservation(reply, state.operationKey);
  if (reply.outcome !== 'occurred' || reply.receipt !== state.receipt) throw Error('Wrong recovery evidence');
  process.stdout.write(JSON.stringify(resume()));
}
