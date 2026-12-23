import { isHttpProblem, unavailableResponse } from '../problem.mjs';
import assert from 'node:assert/strict';

// One simulated system of record, one key per branch. Each position orders
// a commit, a close or a read. The close and commit share that ordering.
function ledger() {
  let position = 0;
  let committed;
  let closed;
  function commit() {
    if (closed || committed) return false;
    committed = ++position;
    return true;
  }
  function close() {
    closed ??= ++position;
  }
  function read({ through = ++position, exhausted = true } = {}) {
    const found = committed && committed <= through;
    const rulesOutWrite = exhausted && closed && through >= closed;
    const outcome = found ? 'occurred' : rulesOutWrite ? 'none' : 'unknown';
    return {
      outcome,
      source: 'model invoice ledger',
      window: { from: 0, through },
      checkedAt: new Date().toISOString(),
      exhausted,
      closedAt: closed ?? null,
    };
  }
  return { read, commit, close };
}

// HTTP failed before an MCP result arrived. Keep diagnostic information
// separate from the last successfully observed outcome.
async function unavailableLookup() {
  const reply = unavailableResponse();
  assert.ok(isHttpProblem(reply));
  const problem = await reply.json();
  assert.equal(problem.status, reply.status);
  assert.ok(!('outcome' in problem));
  return problem;
}

export async function coverageCase() {
  const delayed = ledger();
  const open = delayed.read();
  assert.equal(open.outcome, 'unknown');
  const problem = await unavailableLookup();
  assert.ok(delayed.commit());
  delayed.close();
  const stale = delayed.read({ through: open.window.through });
  assert.equal(stale.outcome, 'unknown');
  const late = delayed.read();
  assert.equal(late.outcome, 'occurred');

  // Closing first makes every subsequent delivery ineffective. An empty
  // search must still cover the whole history up to that close.
  const stopped = ledger();
  stopped.close();
  const partial = stopped.read({ exhausted: false });
  assert.equal(partial.outcome, 'unknown');
  assert.equal(stopped.commit(), false);
  const final = stopped.read();
  assert.equal(final.outcome, 'none');

  const row = r =>
    `0–${r.window.through} · ${r.exhausted ? 'complete' : 'partial'} · ${r.closedAt ? 'closed at ' + r.closedAt : 'open'} → ${r.outcome}`;
  return {
    observed: 'An empty search can precede a committed write.',
    observations: { open, stale, late, partial, final },
    problem,
    facts: [
      ['Source / window', 'Invoice ledger · simulated log positions'],
      ['A  Empty history', row(open)],
      ['HTTP ' + problem.status, 'application/problem+json · no new evidence'],
      ['Delayed write', 'Commit at 2 succeeds. Close at 3.'],
      ['Stale search', row(stale)],
      ['Fresh search', row(late)],
      ['B  Close first', row(partial)],
      ['Delayed write', 'Commit refused by the closed ledger.'],
      ['Fresh search', row(final)],
    ],
    action: 'Require complete history through an enforced close.',
  };
}
