import assert from 'node:assert/strict';
import { compareQuotes } from './quote-hashes.mjs';
import { statusTool } from './invoices.mjs';
import { captureMessage, paid } from './protocol.mjs';

// Obtain a real second offer before repricing. Never sign it. The attempted
// retry carries the first purchase's entire payment envelope, including its key.
/** @returns {Promise<import('./trace.mjs').Step<'toolSwap'>>} */
export async function probeTool(rig, { quote, meta }) {
  const balance = await rig.balance();
  const other = await rig.quote(rig.request({}, statusTool));
  const { tool, amount } = quote.terms;
  assert.notEqual(tool, other.terms.tool);
  for (const field of ['amount', 'currency', 'payee', 'argumentsHash']) {
    assert.equal(other.terms[field], quote.terms[field], field);
  }
  assert.notEqual(other.hash, quote.hash);

  const request = rig.request(meta, statusTool);
  const original = { ...quote.request.params, _meta: { ...quote.request.params._meta, ...meta } };
  assert.deepEqual(request.params, { ...original, name: statusTool });
  assert.equal(meta[paid].termsHash, quote.hash);
  const key = meta[paid].operationKey;
  const row = await rig.settlements.findCall(rig.server.id, 'demo:' + key);
  assert.equal(row.fingerprint, rig.fingerprint(original));
  const attempted = rig.fingerprint(request.params);
  assert.notEqual(attempted, row.fingerprint);

  const response = await rig.dispatch(request);
  assert.equal(response.error?.code, -32602);
  assert.equal(response.error.data.reason, 'invalid_payment');
  assert.match(response.error.data.detail, /operationKey was used for another call/);
  assert.equal(response.result, undefined);
  assert.equal(rig.exchanges.length, 1);
  assert.equal(rig.exchanges[0].request.params.name, tool);
  assert.deepEqual(rig.counts, { signatures: 1, executions: 1, submissions: 1 });
  assert.equal(await rig.balance(), balance);

  return {
    name: 'toolSwap',
    tool,
    ...compareQuotes(quote, other),
    alternate: other.terms.tool,
    args: request.params.arguments,
    amount,
    alternateAmount: other.terms.amount,
    quoteId: other.request.id,
    rpcId: request.id,
    operationKey: key,
    nonce: meta['x402/payment'].payload.authorization.nonce,
    stored: row.fingerprint,
    attempted,
    balance,
    code: response.error.code,
    reason: response.error.data.reason,
    detail: response.error.data.detail,
    counts: { ...rig.counts },
    wire: [
      ['Host → Paid MCP server · request a status quote', other.request],
      ['Paid MCP server → Host · signed price for invoice_status', other.response],
      ['Host → Paid MCP server · change only params.name', captureMessage(request)],
      ['Paid MCP server → Host · purchase key belongs to another call', response],
    ],
  };
}
