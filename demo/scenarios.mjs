import { proposalFor } from './cases/proposals.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { canonical, resultHash, verify } from '../verify/paid-call.mjs';
import { runWorker } from './purchase.mjs';
import { extra } from './cases/index.mjs';
import { modelCase } from './model.mjs';

/** @type {Array<[name:string,source:string,expected:string]>} */
const core = [
  ['Paid tool call', 'Billing', 'A valid authorization buys one answer.'],
  ['Identical retry', 'Billing', 'Same purchase returns the same receipt.'],
  ['Lost reply', 'Billing', 'Drop after settlement. Recover without a second charge.'],
  ['Client restart', 'Billing', 'Local lookup with operationKey after restart. No payment proof.'],
  ['Price change', 'Billing', 'New price cannot alter a settled purchase.'],
  ['Changed argumentsHash', 'Verifier', 'Reject an altered digest in signed terms.'],
  ['Changed payee', 'Verifier', 'Reject an altered payment destination in signed terms.'],
  ['Changed answer', 'Verifier', 'Detect a result that does not match the signed digest.'],
  ['Concurrent retries', 'Billing', 'Block overlapping executions and replay the saved answer.'],
  ['Paid before execution', 'Model', 'Client-settled rail. Sign not_executed without a result.'],
  ['Confirmation timeout', 'Billing', 'Keep the same transaction pending until mined.'],
  ['MPP credential-free lookup', 'Model', 'Reject reuse. Restore via an authorized operationKey lookup.'],
  ['Independent Base evidence', 'Base', 'Check signatures, calldata, logs and transaction timing.'],
  ['Same-price tool swap', 'Billing', 'A balance payment cannot buy a status lookup at the same price.'],
];

export const cases = core.concat(
  extra.map(
    ({ name, source, expected }) => /** @type {[string, string, string]} */ ([name, source, expected]),
  ),
);
export const extraCase = id => extra[id - core.length - 1];

// These three matrix cases mutate the historical Base fixture. Keep their
// provenance explicit so they cannot be mistaken for the current invoice.
const mutations = new Map([
  [6, { path: ['terms', 'argumentsHash'], value: 'sha256:' + '0'.repeat(64) }],
  [7, { path: ['terms', 'payee'], value: '0x' + '0'.repeat(40) }],
  [8, { path: ['result', 'content', '0', 'text'], value: 'rain' }],
]);

async function tamper(id) {
  const sample = JSON.parse(
    readFileSync(new URL('../verify/fixtures/base-mainnet-call.json', import.meta.url), 'utf8'),
  );
  const original = await verify(sample);
  assert.ok(original.ok);
  const { path, value } = mutations.get(id);
  const answer = path[0] === 'result';
  const target = answer ? 'answer' : 'terms';
  const parent = path.slice(0, -1).reduce((node, key) => node[key], sample);
  const key = path.at(-1);
  const before = parent[key];
  assert.notEqual(before, value);
  parent[key] = value;
  const trial = await verify(sample);
  assert.equal(trial.ok, false);
  assert.deepEqual(
    trial.checks.filter(c => c.ok === false).map(c => c.name),
    [target],
  );
  const expected = answer ? original.receipt.resultHash : original.offer.termsHash;
  const actual = answer
    ? resultHash(sample.result)
    : createHash('sha256').update(canonical(sample.terms)).digest('hex');
  assert.notEqual(expected, actual);
  return {
    observed: 'Original accepted. Altered copy rejected at ' + target + '.',
    edit: {
      field: path.join('.'),
      before,
      after: value,
      expected,
      actual,
      reference: answer ? 'receipt.resultHash' : 'offer.termsHash',
    },
  };
}

export function scenarioNumber(arg) {
  const index = extra.findIndex(item => 'alias' in item && item.alias === arg);
  return index < 0 ? arg : String(core.length + index + 1);
}

export function scenarioIds(arg) {
  arg = scenarioNumber(arg);
  const range = /^([1-9]\d*)-([1-9]\d*)$/.exec(arg);
  if (range) {
    const first = Number(range[1]),
      last = Number(range[2]);
    if (first > last || last > cases.length)
      throw Error('Choose an ascending range within the scenario list.');
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  }
  if (arg === 'all') return cases.map((_, i) => i + 1);
  if (arg === '13 rpc') return [13];
  if (!/^[1-9]\d*$/.test(arg) || Number(arg) > cases.length)
    throw Error('Use /run 1–' + cases.length + ', /run all or /run 13 rpc.');
  return [Number(arg)];
}

async function exercise(id, { signal, live }) {
  if (mutations.has(id)) return tamper(id);
  if (id === 10 || id === 12) return modelCase(id);
  const scenario = extraCase(id);
  if (scenario?.source === 'Model') return scenario.run();
  if (id === 13) {
    const { crossCheck } = await import('./independent.mjs');
    return crossCheck(undefined, live);
  }
  return runWorker(id, signal);
}

export async function suite(selection, { signal = undefined, progress = undefined } = {}) {
  const results = [];
  for (const id of scenarioIds(selection)) {
    signal?.throwIfAborted();
    const [name, source, expected] = cases[id - 1];
    const item = { id, name, source, expected, proposal: proposalFor(id) };
    progress?.('Running ' + id + '  ·  ' + name + '  /  ' + (source === 'Billing' ? 'Local MCP' : source));
    try {
      const evidence = await exercise(id, { signal, live: selection === '13 rpc' });
      results.push({ ...item, ok: true, ...evidence });
    } catch (error) {
      signal?.throwIfAborted();
      results.push({ ...item, ok: false, observed: String(error.message).split('\n')[0].slice(0, 200) });
    }
  }
  return results;
}
