import { readState, update } from './held-journal.mjs';
import { newOperationKey } from './operation.mjs';
export { initialize, readState } from './held-journal.mjs';

// Only the trusted host opens the journal. Check authority before returning
// any state, including whether a result exists, or contacting the seller.
function delegatedJob(state, { index, actor }) {
  const job = state.jobs[index];
  if (!job?.allowed.includes(actor)) throw Error('Instruction not delegated');
  return job;
}

export function readJob(dir, scope) {
  return delegatedJob(readState(dir), scope);
}

// Fixture for a trusted owner decision. Workers cannot grant themselves access.
export function allowContinuation(dir, { index, actor, operationKey }) {
  return update(dir, state => {
    const job = state.jobs[index];
    if (!operationKey || job.operationKey !== operationKey) throw Error('Wrong instruction');
    if (job.allowed.includes(actor)) return false;
    job.allowed.push(actor);
    return true;
  });
}

export function readOutcome(dir, scope, lookup) {
  const { operationKey } = readJob(dir, scope);
  if (!operationKey) throw Error('Operation not reserved');
  return lookup(operationKey);
}

// The actor is supplied by the trusted test host. No agent identifier
// determines the funding account or creates a new spending allowance.
export function claim(dir, { index, actor, phase }) {
  const result = update(dir, state => {
    const job = delegatedJob(state, { index, actor });
    if (phase === 'checkpoint') {
      state.outcome = 'occurred';
      return true;
    }
    if (job.status !== 'held') return false;
    // A stale status must never re-open an already keyed approval. Preserve
    // its reservation and require reconciliation instead of a new signature.
    if (job.operationKey) {
      job.status = job.receipt ? 'sent' : 'pending';
      return true;
    }
    const { source, intent } = job.evidence;
    if (source !== 'application' && source !== 'user') return false;
    if (intent === 'retry' && state.operationKey) {
      job.status = 'duplicate';
      job.duplicateOf = state.operationKey;
      return true;
    }
    if (intent !== 'independent' || !job.approvedTermsHash) return false;
    return reserve(state, job, actor) && 'claimed';
  });
  // A repair or audit checkpoint can commit without authorizing a send.
  return result === 'claimed';
}

// The caller must establish exclusive ownership of the instruction.
// The budget alone may have room for more than one purchase.
export function reserve(state, job, actor) {
  // Both pending and completed purchases consume the shared allowance.
  const used = state.jobs.reduce(
    (total, row) =>
      row.operationKey || ['pending', 'sent'].includes(row.status) ? total + BigInt(row.fee) : total,
    BigInt(state.spent),
  );
  if (used + BigInt(job.fee) > BigInt(state.limit)) return false;
  job.status = 'pending';
  job.actor = actor;
  job.operationKey = newOperationKey();
  job.relatedTo = state.operationKey;
  return true;
}

// Called by the host only after checking the signed receipt.
export function complete(dir, { index, operationKey, receipt }) {
  return update(dir, state => {
    const job = state.jobs[index];
    if (!receipt || job.operationKey !== operationKey) throw Error('Wrong confirmation');
    if (job.status === 'sent' && job.receipt === receipt) return false;
    if (job.status !== 'pending') throw Error('Unexpected confirmation');
    Object.assign(job, { status: 'sent', receipt });
    return true;
  });
}
