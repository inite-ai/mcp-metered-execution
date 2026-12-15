import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declared } from './protocol.mjs';
import { openLedger } from './invoice-client.mjs';
import { suite, scenarioIds } from './scenarios.mjs';
import { delegate } from './delegation.mjs';
import { session } from './session.mjs';

test('the stdio tool calculates two invoices and rejects unknown IDs and payment credentials', async t => {
  const ledger = await openLedger();
  t.after(() => ledger.close());
  let id = 0;
  const rpc = (method, params) =>
    ledger.forward({ jsonrpc: '2.0', id: ++id, method, params: { _meta: declared, ...params } });
  const discovery = await rpc('server/discover', {});
  assert.ok(discovery.result.supportedVersions.includes('2026-07-28'));
  async function callInvoice(params) {
    const response = await rpc('tools/call', params);
    if (response.error) throw Error(response.error.message);
    return response.result;
  }
  const list = await rpc('tools/list', {});
  const [balance, status] = list.result.tools;
  assert.deepEqual(
    list.result.tools.map(tool => tool.name),
    ['invoice_balance', 'invoice_status'],
  );
  assert.deepEqual(balance.inputSchema, status.inputSchema);
  for (const [invoiceId, expected] of [
    ['INV-1042', 'open'],
    ['INV-1043', 'paid'],
  ]) {
    const result = await callInvoice({ name: status.name, arguments: { invoiceId } });
    assert.deepEqual(result.structuredContent, { invoiceId, status: expected });
  }
  await assert.rejects(
    callInvoice({ name: 'missing', arguments: { invoiceId: 'INV-1042' } }),
    /Unknown invoice tool/,
  );
  const query = invoiceId => callInvoice({ name: 'invoice_balance', arguments: { invoiceId } });
  const open = await query('INV-1042');
  assert.deepEqual(open.structuredContent, {
    invoiceId: 'INV-1042',
    amountDue: '15.00',
    currency: 'USDC',
  });
  assert.deepEqual((await query('INV-1043')).structuredContent, {
    invoiceId: 'INV-1043',
    amountDue: '0.00',
    currency: 'USDC',
  });
  await assert.rejects(query('missing'), /Unknown invoice/);
  await assert.rejects(callInvoice({ _meta: { 'x402/payment': {} } }), /must not reach/);
});

test('sandbox wallet refuses a different agent or owner', () => {
  const { enter, identity } = delegate('test-wallet', '012345abcdef');
  assert.equal(enter(identity).address, 'test-wallet');
  for (const key of ['agentDid', 'ownerDid'])
    assert.throws(() => enter({ ...identity, [key]: 'different' }), /refused/);
});

test('all 14 cases including restart and races retain their evidence classification', async () => {
  assert.throws(() => scenarioIds('all rpc'));
  const results = await suite('all');
  assert.equal(results.length, 14);
  for (const item of results) {
    assert.ok(item.ok, item.name + ' ' + item.observed);
    if (item.source === 'Billing')
      assert.deepEqual(item.counts, { signatures: 1, executions: 1, submissions: 1 });
  }
  assert.deepEqual(
    results.filter(r => r.source === 'Model').map(r => r.id),
    [10, 12],
  );
  assert.deepEqual(scenarioIds('14'), [14]);
  assert.throws(() => scenarioIds('15'));
  assert.match(results[11].observed, /occurred .*answer unavailable/);
  assert.deepEqual(results[11].counts, { payments: 1, executions: 1 });
  assert.equal(results[13].comparison.reason, 'invalid_payment');
  assert.deepEqual(results[12].sources, ['snapshot']);
  assert.equal(results[12].checks.length, 39);
});

test('case 14 shows both matching fees and the actual reason for refusal', async () => {
  const app = session();
  await app.execute('/run 14');
  const screen = app.screen(79);
  assert.match(screen, /invoice_balance +0\.02 USDC/);
  assert.match(screen, /invoice_status +0\.02 USDC/);
  assert.match(screen, /-32602 · invalid_payment/);
  assert.match(screen, /operationKey was used for another call/);
  assert.match(screen, /Original receipt recovered/);
  assert.ok(screen.split('\n').every(line => line.length <= 79));
});

test('scenario commands show only tests run in this session', async () => {
  const app = session();
  await app.execute('/scenarios');
  assert.match(app.screen(79), /0\/12 checks/);
  await app.execute('/run 12');
  assert.match(app.screen(79), /MODEL OK/);
  await app.execute('/case 1');
  assert.match(app.screen(79), /Not run yet/);
  await app.execute('/coverage');
  assert.match(app.screen(79), /1\/2 models/);
  await app.execute('/failures');
  assert.match(app.screen(79), /No failures recorded/);
});

test('the matrix identifies the historical fixture and shows each edited field', async () => {
  const app = session();
  for (const [id, field] of [
    [6, 'terms.argumentsHash'],
    [7, 'terms.payee'],
    [8, 'result.content.0.text'],
  ]) {
    await app.execute('/run ' + id);
    const screen = app.screen(79);
    assert.ok(screen.includes('Historical Base export'));
    assert.ok(screen.includes(String(field)));
    assert.match(screen, /Original +.+\n +Changed +.+/);
    assert.match(screen, /Expected +.+\n +Rebuilt +.+/);
    assert.ok(screen.split('\n').every(line => line.length <= 79));
  }
});
