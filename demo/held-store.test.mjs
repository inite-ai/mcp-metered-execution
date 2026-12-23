import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { delegate } from './delegation.mjs';
import { initialize, claim, complete, readState } from './held-store.mjs';

test('a wallet grant alone cannot claim another agent’s instruction or reset the wallet cap', t => {
  const owner = delegate('payer', 'first');
  const first = owner.identity;
  const second = owner.grantAgent();
  assert.doesNotMatch(first.ownerDid, /^did:/);
  assert.notEqual(owner.enter(first).id, first.ownerDid);
  assert.deepEqual(owner.enter(first), owner.enter(second));
  const dir = mkdtempSync(join(tmpdir(), 'shared-cap-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const jobs = [first, second].map(({ agentDid }) => ({
    allowed: [agentDid],
    status: 'held',
    approvedTermsHash: 'terms',
    fee: '20000',
    evidence: { source: 'user', intent: 'independent' },
  }));
  initialize(dir, { jobs, limit: '30000', spent: '0' });
  const take = (who, index) => claim(dir, { actor: who.agentDid, index, phase: 'resume' });
  assert.throws(() => take(second, 0), /not delegated/);
  assert.equal(take(first, 0), true);
  assert.throws(() => take(second, 0), /not delegated/);
  assert.equal(take(second, 1), false);
  const { operationKey } = readState(dir).jobs[0];
  const confirmation = { index: 0, operationKey, receipt: 'verified' };
  assert.throws(() => complete(dir, { ...confirmation, operationKey: 'other' }), /Wrong confirmation/);
  assert.equal(complete(dir, confirmation), true);
  assert.equal(complete(dir, confirmation), false);
  assert.equal(take(second, 1), false);
  assert.equal(readState(dir).jobs[1].status, 'held');
});

test('a stale held status cannot erase a key or free its fee for a second task', t => {
  const dir = mkdtempSync(join(tmpdir(), 'stale-status-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const task = {
    status: 'held',
    allowed: ['A', 'B'],
    fee: '20000',
    approvedTermsHash: 'approved',
    evidence: { source: 'user', intent: 'independent' },
  };
  const take = index => claim(dir, { index, actor: 'B', phase: 'resume' });
  initialize(dir, {
    jobs: [{ ...task, operationKey: 'original', actor: 'A' }, task],
    spent: '0',
    limit: '30000',
  });
  assert.equal(take(1), false);
  assert.equal(take(0), false);
  assert.equal(take(0), false);
  assert.deepEqual(readState(dir).jobs[0], {
    ...task,
    status: 'pending',
    operationKey: 'original',
    actor: 'A',
  });
  assert.equal(take(1), false);
});

test('a stale approval stays spent even when another charge fits the cap', t => {
  const dir = mkdtempSync(join(tmpdir(), 'stale-paid-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const job = {
    status: 'held',
    allowed: ['A'],
    actor: 'A',
    fee: '20000',
    approvedTermsHash: 'approved',
    evidence: { source: 'user', intent: 'independent' },
    operationKey: 'original',
    receipt: 'verified',
  };
  initialize(dir, { jobs: [job], spent: '0', limit: '50000' });
  assert.equal(claim(dir, { index: 0, actor: 'A', phase: 'resume' }), false);
  assert.deepEqual(readState(dir).jobs[0], { ...job, status: 'sent' });
});
