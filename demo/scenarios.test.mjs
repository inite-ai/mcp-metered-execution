import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declared } from './protocol.mjs';
import { openLedger } from './invoice-client.mjs';
import { cases, suite, scenarioIds } from './scenarios.mjs';
import { delegate } from './delegation.mjs';
import { scenarioPanel } from './cases/panel.mjs';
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

test('all 63 cases including restart and races retain their evidence classification', async () => {
  assert.throws(() => scenarioIds('all rpc'));
  const results = await suite('all');
  assert.equal(results.length, 63);
  for (const item of results) {
    assert.ok(item.ok, item.name + ' ' + item.observed);
    if (item.source === 'Billing' && item.id <= 14)
      assert.deepEqual(item.counts, { signatures: 1, executions: 1, submissions: 1 });
  }
  assert.deepEqual(
    results.filter(r => r.source === 'Model').map(r => r.id),
    [10, 12, 48, 50, 63],
  );
  assert.deepEqual(scenarioIds('14'), [14]);
  assert.throws(() => scenarioIds('64'));
  assert.deepEqual(scenarioIds('9d'), [49]);
  assert.deepEqual(scenarioIds('9457'), [51]);
  assert.deepEqual(results[50].counts, { signatures: 0, executions: 0, submissions: 0 });
  assert.deepEqual(scenarioIds('held'), [52]);
  assert.deepEqual(
    results[51].rows.map(row => [row.evidence.source, row.status, row.sends]),
    [
      ['nobody', 'held', 0],
      ['model', 'held', 0],
      ['application', 'duplicate', 0],
      ['user', 'held', 0],
      ['user', 'sent', 1],
    ],
  );
  for (const [i, alias] of [
    'race',
    'signed',
    'settled',
    'group',
    'funded',
    'eight',
    'claim',
    'tool',
    'authority',
    'stale',
  ].entries()) {
    assert.deepEqual(scenarioIds(alias), [53 + i]);
  }
  assert.deepEqual(
    results.slice(52, 62).map(row => [row.counts.signatures, row.mined]),
    [
      [1, 1],
      [2, 1],
      [2, 2],
      [1, 1],
      [2, 2],
      [1, 1],
      [1, 1],
      [2, 2],
      [1, 1],
      [2, 2],
    ],
  );
  assert.equal(results[61].charged, '40000');
  assert.deepEqual(results[60].access, { deniedHostLookups: 0, otherBuyerLookups: 2, authorizedLookups: 1 });
  assert.deepEqual(scenarioIds('window'), [63]);
  const repriced = results[48];
  assert.deepEqual(repriced.recoveryDelta, { signatures: 0, executions: 0, submissions: 0 });
  assert.deepEqual(repriced.counts, { signatures: 2, executions: 2, submissions: 2 });
  assert.equal(repriced.mined, 2);
  assert.equal(repriced.interrupted.exhausted, false);
  assert.equal(repriced.observation.exhausted, true);
  assert.equal(repriced.observation.source, 'retained-paid-calls');
  assert.equal(repriced.observation.window.kind, 'current-record');
  assert.deepEqual(repriced.observation.window, repriced.interrupted.window);
  assert.ok(Number.isFinite(Date.parse(repriced.observation.checkedAt)));
  assert.equal(repriced.charged, '50000');
  assert.match(results[11].observed, /occurred .*answer unavailable/);
  assert.deepEqual(results[11].counts, { payments: 1, executions: 1 });
  assert.equal(results[13].comparison.reason, 'invalid_payment');
  assert.deepEqual(results[12].sources, ['snapshot']);
  assert.equal(results[12].checks.length, 39);
  assert.deepEqual(
    results.map(r => r.name),
    cases.map(([name]) => name),
  );
  assert.deepEqual(
    results.filter(r => r.limitation).map(r => r.id),
    [28, 29, 30, 32, 33, 34, 40, 43, 44, 47],
  );
  for (const item of results.slice(14).filter(row => row.source === 'Billing')) {
    assert.ok(item.action && item.facts.length >= 2, item.name);
    assert.ok(item.counts.submissions >= item.mined, item.name);
    assert.doesNotMatch(JSON.stringify(item), /0x[a-f0-9]{130}|KEY_SEAL_SECRET|sealed:v1:/i);
  }
  assert.equal(results[14].charged, '40000');
  assert.equal(results[28].mined, 1);
  assert.equal(results[29].mined, 0);
  assert.equal(results[35].mined, 1);
  assert.equal(results[39].mined, 0);
  assert.equal(results[42].mined, 0);
  assert.equal(results[46].mined, 1);
  const panel = scenarioPanel({
    paint: (_, s) => s,
    progress: undefined,
    signal: undefined,
    executeSuite: async () => results,
  });
  assert.ok(await panel.run('all'));
  assert.match(panel.screen(), /58\/58 checks +5\/5 models +10 limits +0 failed/);
  panel.select('limits', '');
  assert.equal(panel.screen().match(/ LIMIT$/gm).length, 10);
  panel.select('failures', '');
  assert.match(panel.screen(), /No failures recorded/);
  for (const item of results.slice(14)) {
    panel.select('case', String(item.id));
    const screen = panel.screen();
    if (item.id === 62) assert.match(screen, /REPRODUCED/);
    if (item.limitation) {
      assert.match(screen, /Protocol proposal/);
      assert.match(screen, /Target test/);
      assert.doesNotMatch(screen, /PASS/);
    }
    assert.match(screen, /Host action/);
    assert.ok(screen.split('\n').length <= 20, screen);
    for (const line of screen.split('\n')) assert.ok(line.length <= 79, line);
  }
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
  assert.match(app.screen(79), /0\/58 checks/);
  await app.execute('/run 12');
  assert.match(app.screen(79), /MODEL OK/);
  await app.execute('/case 1');
  assert.match(app.screen(79), /Not run yet/);
  await app.execute('/coverage');
  assert.match(app.screen(79), /1\/5 models/);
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

test('scenario groups, ranges and detail navigation preserve the original selection', async () => {
  assert.deepEqual(scenarioIds('35-37'), [35, 36, 37]);
  for (const range of ['0-1', '15-14', '1-64', '13-14 rpc']) assert.throws(() => scenarioIds(range));
  const app = session();
  await app.execute('/scenarios');
  for (const [index, group] of ['1-14', '15-26', '27-35', '36-48', '49-63'].entries()) {
    const screen = app.screen(79);
    assert.ok(screen.includes('/run ' + group));
    assert.ok(screen.split('\n').length <= 20);
    for (const line of screen.split('\n')) assert.ok(line.length <= 79, line);
    if (index < 4) await app.execute('');
  }
  await app.execute('b');
  assert.match(app.screen(79), /36-48/);
  await app.execute('/scenarios 4');
  await app.execute('/case 9d');
  assert.match(app.screen(79), /9d · Reprice after restart/);
  await app.execute('/case 40');
  await app.execute('');
  assert.match(app.screen(79), /36-48/);
  await app.execute('/limits');
  assert.match(app.screen(79), /No limitations recorded/);
  await assert.rejects(app.execute('/scenarios 6'));
  await assert.rejects(app.execute('/case 13 rpc'));
});

test('protocol proposals display projected lookup fields without running any local seller', async () => {
  const app = session({ run: async () => assert.fail('unexpected purchase') });
  await app.execute('/proposals');
  const index = app.screen(79);
  assert.match(index, /Outcome +Answer +Payment/);
  const ids = [28, 29, 30, 32, 33, 34, 40, 43, 44, 47];
  for (const id of ids) {
    await app.execute('/proposals ' + id);
    const detail = app.screen(79);
    assert.doesNotMatch(detail, /Billing|USDC|x402|PASS|NOT RUN/);
    assert.match(detail, /same operationKey/);
    assert.match(detail, /proposal for discussion/);
    assert.ok(detail.split('\n').length <= 20);
    for (const line of detail.split('\n')) assert.ok(line.length <= 79, line);
    await app.execute('');
    assert.equal(app.screen(79), index);
  }
  await assert.rejects(app.execute('/proposals 1'));
  await app.execute('/coverage');
  assert.match(app.screen(79), /0\/58 checks/);
});
