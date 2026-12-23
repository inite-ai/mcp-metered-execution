import { challengeNames } from './tamper.mjs';
import { timeline } from './timeline.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { session, suggestions } from './session.mjs';

test('the palette prioritizes exact commands and stops at arguments', () => {
  assert.equal(suggestions('/step')[0][0], 'step');
  assert.equal(suggestions('/steps')[0][0], 'steps');
  assert.deepEqual(suggestions('/step 4'), []);
  assert.deepEqual(suggestions('/unknown'), []);
});

test('guide and check work without starting Billing, with or without color', async t => {
  // Both renderers must observe the same instant for the dated chain report.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 16) });
  const run = () => assert.fail('unexpected Billing launch');
  const plain = session({ run });
  const styled = session({ run, color: true });
  for (const command of ['/help', '/guide', '', 'b', '/guide 9', '/check', '/inspect', '/inspect', '']) {
    await plain.execute(command);
    await styled.execute(command);
    const screen = styled.screen(80);
    assert.ok(screen.includes('\x1b['));
    assert.equal(stripVTControlCharacters(screen), plain.screen(80));
  }
  assert.match(plain.screen(80), /SAVED EVIDENCE/);
  await assert.rejects(plain.execute('/guide 0'), /Choose a number/);
  await assert.rejects(plain.execute('/step 1'), /Run \/demo/);
  await assert.rejects(plain.execute('/save'), /Run \/demo/);
  await assert.rejects(plain.execute('/demo --live'), /Unexpected arguments/);
  assert.equal(await plain.execute('/exit'), false);
});

test('navigation, saving and offline inspection do not trigger a second run', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'paid-session-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'buyer bundle.json');
  let runs = 0;
  const app = session({
    run: async () => {
      if (++runs > 1) throw Error('second run failed');
      return { steps: [{ name: 'offer' }, { name: 'recover' }], bundle: { result: 'saved' } };
    },
  });
  await app.execute('/demo');
  await app.execute('/next');
  await app.execute('/back');
  await app.execute('/step 2');
  await app.execute('/inspect');
  assert.match(app.screen(80), /recover/);
  await app.execute('/check');
  await app.execute('/inspect');
  await app.execute('/inspect');
  assert.match(app.screen(80), /Base mainnet snapshot/);
  await app.execute('b');
  assert.match(app.screen(80), /SAVED EVIDENCE/);
  await app.execute('/save ' + path);
  await assert.rejects(app.execute('/save ' + path), { code: 'EEXIST' });
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { result: 'saved' });
  assert.equal(runs, 1);
  await assert.rejects(app.execute('/demo'), /second run failed/);
  await app.execute('/step 2');
  await app.execute('/inspect');
  assert.match(app.screen(80), /recover/);
  await assert.rejects(app.execute('/step 3'), /Choose a number/);
});

test('all guide pages fit a presentation terminal and return home', async () => {
  const app = session();
  await app.execute('/guide');
  const pages = readFileSync(new URL('./GUIDE.ru.md', import.meta.url), 'utf8').match(/^## /gm).length;
  assert.ok(pages >= 10);
  for (let number = 1; number <= pages; number++) {
    const page = app.screen(80);
    assert.ok(page.includes(number + '/' + pages));
    assert.ok(page.split('\n').length <= 20, 'Guide page ' + number);
    for (const line of page.split('\n')) assert.ok(line.length <= 79, line);
    await app.execute('');
  }
  assert.match(app.screen(80), /MCP Paid Calls/);
});

test('the role guide works offline and returns to the same view, including an inspection', async () => {
  const app = session({ run: () => assert.fail('reading roles must never start Billing') });
  for (const command of ['/clear', '/guide 3', '/check', '/inspect']) {
    await app.execute(command);
    const before = app.screen(79);
    await app.execute('/roles');
    const guide = app.screen(79);
    assert.match(guide, /INITE Billing code locally/);
    assert.match(guide, /INITE Auth .*agent.*wallet:pay.*login/);
    assert.match(guide, /INITE Billing wallet/);
    assert.match(guide, /INITE Billing gateway/);
    assert.match(guide, /Wallet .*checks limits.*signs for the payer/);
    assert.match(guide, /Gateway .*signs offers and receipts/);
    assert.match(guide, /Payee .*payTo/);
    assert.match(guide, /Verifier .*recovered answer/);
    assert.ok(guide.split('\n').length <= 20);
    for (const line of guide.split('\n')) assert.ok(line.length <= 79, line);
    await app.execute('');
    assert.equal(app.screen(79), before);
  }
});

test('step details explain the participants in this exchange', async () => {
  const app = session({ run: async () => ({ steps: timeline.map(name => ({ name })), bundle: {} }) });
  await app.execute('/demo');
  const expected = [
    ['Agent', 'Wallet'],
    ['Host', 'Gateway', 'Tool'],
    ['Host', 'Gateway', 'Seller', 'Tool'],
    ['Host', 'Gateway', 'Seller', 'Payee'],
    ['Agent', 'Host', 'Wallet', 'Payer', 'Payee'],
    ['Host', 'Gateway', 'Tool'],
    ['Host', 'Gateway', 'Tool'],
    ['Relayer', 'Simulator', 'Gateway', 'Harness', 'Host'],
    ['Host', 'Gateway', 'Harness'],
    ['Harness', 'Host', 'Gateway'],
    ['Host', 'Gateway', 'Tool'],
    ['Operator', 'Probe', 'Gateway'],
    ['Host', 'Gateway', 'Harness'],
    ...challengeNames.map(() => ['Harness', 'Verifier']),
    ['Host', 'Seller', 'Verifier', 'Harness'],
  ];
  assert.equal(expected.length, timeline.length);
  for (const [index, roles] of expected.entries()) {
    await app.execute('/inspect ' + (index + 1));
    const details = app.screen(79);
    for (const role of roles)
      assert.ok(details.includes('  ' + role.padEnd(11)), timeline[index] + ' ' + role);
  }
});

test('paced playback applies only to a new trace and forward steps', async () => {
  const seen = [];
  const app = session({
    run: async () => ({ steps: [{ name: 'session' }, { name: 'discover' }] }),
    present: async step => {
      seen.push(step.name);
    },
  });
  for (const line of ['/demo', '', 'b', '/step 2', '/inspect', '', '/ru', '', '/back', '/next']) {
    await app.execute(line);
  }
  assert.deepEqual(seen, ['session', 'discover', 'discover']);
});
