import assert from 'node:assert/strict';
import { describeRefusal, isHttpProblem, unavailableResponse } from '../problem.mjs';
import { paid, selectOffer } from '../protocol.mjs';
import { finish } from './evidence.mjs';

// Render the proposed envelope alongside the real signed offer. The
// original response and the 20-step presentation remain byte-for-byte intact.
async function problemCase(rig) {
  const http = unavailableResponse();
  assert.ok(isHttpProblem(http));
  const transport = await http.json();
  assert.equal(transport.status, http.status);
  const { request, response, hash } = await rig.quote();
  const original = structuredClone(response);
  const challenge = response.result._meta[paid];
  const result = describeRefusal(response.result);
  const proposal = { ...response, result };
  const problem = result.structuredContent.problem;
  assert.equal(selectOffer(request, proposal).row.termsHash, hash);
  const mirrored = { ...result, content: [{ type: 'text', text: JSON.stringify(result.structuredContent) }] };
  assert.equal(selectOffer(request, { ...proposal, result: mirrored }).row.termsHash, hash);
  assert.deepEqual(response, original);
  assert.deepEqual(result._meta, original.result._meta);
  assert.ok(!('status' in problem));
  // A diagnostic alone must never prompt the host to sign.
  assert.throws(
    () => selectOffer(request, { ...proposal, result: { ...result, _meta: {} } }),
    /Missing paid-calls/,
  );
  return finish(rig, [0, 0, 0, 0], {
    observed: 'The host reads the offer only from paid-calls metadata.',
    facts: [
      ['HTTP error', http.status + ' · ' + http.headers.get('content-type')],
      ['HTTP detail', transport.detail],
      ['MCP proposal', 'tools/call · complete · isError = true'],
      ['MCP diagnostic', 'structuredContent.problem'],
      ['type / title', new URL(problem.type).hash + ' · ' + problem.title],
      ['detail', problem.detail],
      ['result._meta', challenge.reason + ' · signed terms ' + hash.slice(0, 8)],
      ['Without _meta', 'Problem alone → no authorization'],
    ],
    action: 'Use the diagnostic for display. Verify the signed offer.',
  });
}

/** @type {import('./evidence.mjs').Scenario} */
export const problemDetails = {
  name: 'RFC 9457 · error or offer?',
  expected: 'An HTTP failure cannot stand in for a paid MCP offer.',
  run: problemCase,
};
