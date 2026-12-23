import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { boundNonce, canonical, verify } from '../verify/paid-call.mjs';
import { evidence } from './evidence.mjs';
import { timeline } from './timeline.mjs';
import { baseUSDC, discover as discoverTools, paid as extension, selectOffer } from './protocol.mjs';
import { session as createSession } from './session.mjs';
import { compactRequest } from './wire.mjs';
import { createHash } from 'node:crypto';
import { terminalView, Transcript } from './tui/layout.mjs';
import { MessageViewer } from './tui/messages.mjs';
import { Editor } from './tui/editor.mjs';
import { commandAt } from './tui/mouse.mjs';
import { stripVTControlCharacters as plain } from 'node:util';
import { comparison } from './comparison.mjs';
import { walkthrough } from './walkthrough.mjs';
import { cues } from './tui/pacing.mjs';
import { short } from './exchanges.mjs';
import { stepRenderer } from './screens.mjs';

// The interactive terminal reserves its last column and four editor rows.
const renderStep = stepRenderer({ width: 79 });
const cli = fileURLToPath(new URL('paid.mjs', import.meta.url));
const run = (...args) =>
  spawnSync(process.execPath, [cli, ...args], {
    cwd: tmpdir(),
    encoding: 'utf8',
    timeout: 180_000,
  });

test('offline check works from outside the repo and reports three negative controls', () => {
  const result = run('check', '--json');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.steps.length, 1);
  const [base] = report.steps;
  assert.equal(base.checks.length, 8);
  assert.deepEqual(base.rejected, ['city', 'payee', 'answer']);
  assert.match(renderStep(base, [1, 1]), /Bundled DID document/);
  assert.match(renderStep(base, [1, 1]), /No INITE Billing or INITE Auth calls/);
});

test('a snapshot for another transaction or a missing set of logs fails', async () => {
  const chain = JSON.parse(
    readFileSync(new URL('../verify/fixtures/base-mainnet-call-chain.json', import.meta.url), 'utf8'),
  );
  await assert.rejects(evidence(undefined, { ...chain, transaction: '0x0' }), /failed at chain/);
  chain.receipt.logs = [];
  await assert.rejects(evidence(undefined, chain), /failed at chain/);
});

test('never accepts live mode and never silently substitutes a snapshot for Billing', () => {
  assert.equal(run('demo', '--live').status, 1);
  const result = run('demo', '--billing', 'missing-billing-checkout', '--json');
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).ok, false);
  assert.match(JSON.parse(result.stdout).error, /Billing demo unavailable/);
});

test('Billing: one authorized charge, one tool run, same receipt after repricing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-demo-'));
  try {
    const saved = join(dir, 'recovered.json');
    const result = run('demo', '--save', saved, '--json');
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const { steps } = JSON.parse(result.stdout);
    assert.deepEqual(
      steps.map(d => d.name),
      timeline,
    );
    const [
      session,
      discover,
      unpaid,
      offer,
      auth,
      refusal,
      tool,
      paid,
      retry,
      mismatch,
      swap,
      price,
      afterPrice,
    ] = steps;
    const request = offer.wire[0][1];
    const response = offer.wire[1][1];
    await t.test('Billing advertises a price and challenges the same unpaid call', async () => {
      assert.deepEqual(
        discover.wire.filter(([, m]) => m.method).map(([, m]) => m.method),
        ['server/discover', 'tools/list'],
      );
      const [init, hello, list, catalogue] = discover.wire.map(([, msg]) => msg);
      const clientKey = 'io.modelcontextprotocol/clientCapabilities';
      const capabilities = init.params._meta[clientKey];
      assert.deepEqual(hello.result.supportedVersions, ['2026-07-28']);
      assert.equal(hello.result.resultType, 'complete');
      for (const step of steps) {
        for (const [, packet] of step.wire ?? []) {
          assert.doesNotMatch(JSON.stringify(packet), /prepaid|ai\.inite\/credit/i);
          if (packet.method) {
            assert.equal(packet.params._meta['io.modelcontextprotocol/protocolVersion'], '2026-07-28');
            assert.ok(packet.params._meta['io.modelcontextprotocol/clientInfo'].name);
            assert.deepEqual(
              packet.params._meta[clientKey],
              packet.method === 'io.github.kingyewchoo/get-outcome'
                ? { extensions: { 'io.github.kingyewchoo/call-outcome': {} } }
                : capabilities,
            );
          }
          if (packet.result) assert.equal(packet.result.resultType, 'complete');
        }
      }
      assert.deepEqual(capabilities.extensions[extension].methods, ['x402']);
      assert.deepEqual(hello.result.capabilities.extensions[extension].methods, ['x402']);
      assert.deepEqual(hello.result.capabilities.extensions[extension].units, [baseUSDC]);
      assert.deepEqual(list.params._meta[clientKey], capabilities);
      for (const toolEntry of catalogue.result.tools) {
        assert.deepEqual(toolEntry._meta[extension].price, { unit: baseUSDC, amount: '20000' });
        assert.deepEqual(toolEntry._meta[extension].price, response.result._meta[extension].price);
      }
      assert.match(renderStep(discover, [2, timeline.length]), /INITE.*draft adds prices/);
      assert.match(renderStep(unpaid, [3, timeline.length]), /isError = true/);
      assert.match(renderStep(offer, [4, timeline.length]), /no new request/);
      assert.deepEqual(unpaid.wire, offer.wire);
      assert.equal(unpaid.request.id, list.id + 1);
      assert.deepEqual(unpaid.wire[0][1], unpaid.request);
      assert.deepEqual(JSON.parse(compactRequest(unpaid.request)), unpaid.request);
      assert.deepEqual(unpaid.request.params, {
        name: discover.tool,
        arguments: { invoiceId: 'INV-1042' },
        _meta: init.params._meta,
      });
      assert.equal(unpaid.wire[1][1].id, unpaid.request.id);
      assert.ok(!('error' in response));
      assert.equal(response.result.isError, true);
      assert.equal(response.result.structuredContent.x402Version, 2);
      assert.deepEqual(JSON.parse(response.result.content[0].text), response.result.structuredContent);
      assert.equal(unpaid.reason, 'payment_required');
      assert.deepEqual(unpaid.counts, { signatures: 0, executions: 0, submissions: 0 });
      assert.equal(request.id, unpaid.request.id);
      assert.equal(auth.challengeId, request.id);
      assert.deepEqual(offer.advertised, ['x402']);

      assert.equal(request.method, 'tools/call');
      assert.equal(request.params.name, discover.tool);
      assert.ok(!('x402/payment' in request.params._meta));

      assert.equal(response.id, request.id);
      assert.equal(response.result._meta[extension].reason, 'payment_required');
      assert.equal(selectOffer(request, response).option.amount, '20000');
      assert.throws(
        () => selectOffer(request, { jsonrpc: '2.0', id: request.id, error: { code: -32402 } }),
        /legacy -32402.*pinned Billing/,
      );
    });
    await t.test('the hash explanation follows the inputs of the signed offer and both fresh quotes', () => {
      const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
      const { termsId, ...body } = offer.terms;
      assert.equal(body.argumentsHash, 'sha256:' + digest(request.params.arguments));
      assert.equal(termsId, 't-' + digest(body).slice(0, 16));
      assert.equal(offer.hash, digest(offer.terms));
      const panel = renderStep(offer, [4, timeline.length]);
      for (const part of ['H(arguments)', 'H(body)', 'H(terms with termsId)', termsId, short(offer.hash)])
        assert.ok(panel.includes(part), part);
      const details = walkthrough(offer, (_, text) => text).join('\n');
      for (const input of [request.params.arguments, body, offer.terms])
        assert.ok(details.includes(canonical(input)));
      for (const step of [swap, price]) {
        const current = selectOffer(step.wire[0][1], step.wire[1][1]).row;
        assert.ok(step.sameArguments);
        assert.equal(step.argumentsHash, body.argumentsHash);
        assert.equal(step.oldHash, offer.hash);
        assert.equal(step.newHash, digest(current.terms));
        assert.equal(step.newId, current.terms.termsId);
        assert.deepEqual(step.changed, step === swap ? ['termsId', 'tool'] : ['amount', 'termsId']);
      }
    });
    await t.test('missing extension or price stops discovery before the first tools/call', async () => {
      for (const remove of [
        messages => delete messages[1].result.capabilities.extensions[extension],
        messages => delete messages[3].result.tools[0]._meta[extension],
      ]) {
        const messages = structuredClone(discover.wire.map(([, msg]) => msg));
        remove(messages);
        const fake = {
          tool: discover.tool,
          counts: discover.counts,
          rpc: (method, params) => ({ method, params }),
          dispatch: msg => ({ 'server/discover': messages[1], 'tools/list': messages[3] })[msg.method],
        };
        await assert.rejects(
          discoverTools(fake),
          /No shared paid-calls method|Expected a fixed catalogue price/,
        );
      }
    });
    await t.test('the host refuses unrelated errors and mismatched offers', () => {
      for (const change of [
        r => r.id++,
        r => {
          r.error = { code: 402 };
        },
        r => {
          delete r.result._meta[extension];
        },
        r => {
          r.result.resultType = 'input_required';
        },
        r => {
          r.result.isError = false;
        },
        r => {
          r.result._meta[extension].reason = 'invalid_payment';
        },
        r => {
          r.result.structuredContent.accepts = [];
        },
        r => {
          r.result._meta[extension].price.amount = '20001';
        },
        r => {
          r.result.content[0].text = '{}';
        },
        r => {
          r.result._meta[extension].terms.find(row => row.method === 'x402').terms.tool = 'other';
        },
      ]) {
        const invalid = structuredClone(response);
        change(invalid);
        assert.throws(() => selectOffer(request, invalid));
      }
    });
    await t.test('follow one purchase key from paid metadata to lookup input across RPC ids', () => {
      const request = tool.wire[0][1];
      const lookup = retry.wire[0][1];
      const meta = request.params._meta;
      const key = meta[extension].operationKey;
      assert.deepEqual(request.params.arguments, tool.args);
      assert.equal(meta['io.github.kingyewchoo/call-outcome'], undefined);
      assert.notEqual(request.id, lookup.id);
      assert.equal(lookup.params.operationKey, key);
      assert.match(renderStep(auth, [5, timeline.length]), /payment-identifier.info.id = operationKey/);
      const screen = renderStep(tool, [7, timeline.length]);
      assert.ok(screen.includes('params._meta["ai.inite/paid-calls"].operationKey'));
      assert.ok(screen.includes(key));
      assert.equal(paid.operationKey, key);
      assert.ok(renderStep(paid, [8, timeline.length]).includes(key));
      assert.ok(renderStep(auth, [5, timeline.length]).includes('HTTP checkout uses Idempotency-Key'));
      const recovered = renderStep(retry, [9, timeline.length]);
      assert.ok(recovered.includes('params.operationKey'));
      assert.ok(recovered.includes(key));
      assert.ok(renderStep(steps.at(-1), [20, timeline.length]).includes(retry.output));
    });
    await t.test('the tool receives no authorization and the trace hides the signature', async () => {
      const paymentOf = step => step.wire[0][1].params._meta['x402/payment'].payload;
      const rejection = refusal.wire[1][1].result;
      assert.equal(rejection.isError, true);
      assert.deepEqual(JSON.parse(rejection.content[0].text), rejection.structuredContent);
      assert.equal(rejection.structuredContent.x402Version, 2);
      assert.equal(paymentOf(refusal).authorization.value, '10000');
      assert.equal(paymentOf(tool).authorization.value, '20000');
      assert.equal(paymentOf(tool).signature, '[redacted]');
      assert.equal(paymentOf(afterPrice).signature, '[redacted]');
      assert.deepEqual(afterPrice.wire[0][1].params, tool.wire[0][1].params);
      const query = retry.wire[0][1];
      assert.equal(query.method, 'io.github.kingyewchoo/get-outcome');
      assert.deepEqual(Object.keys(query.params).sort(), ['_meta', 'operationKey']);
      assert.doesNotMatch(JSON.stringify(query), /payment|signature|nonce|idempotencyKey/i);
      assert.equal(query.params.operationKey, auth.operationKey);
      assert.notEqual(retry.savedBy, retry.restoredBy);
      assert.deepEqual(retry.checkpoint, { operationKey: auth.operationKey, termsHash: offer.hash });
      const original = tool.wire[0][1].params._meta;
      assert.equal(original[extension].operationKey, auth.operationKey);
      assert.equal(original['x402/payment'].extensions['payment-identifier'].info.id, auth.operationKey);
      assert.notEqual(retry.rpcId, tool.rpcId);
      assert.equal(tool.wire[1][1].id, tool.rpcId);
      assert.equal(tool.wire[2][1].id, tool.rpcId);
      assert.ok(!('x402/payment' in tool.wire[1][1].params._meta));
      assert.equal(paid.wire[0][1].id, tool.rpcId);
      const lookup = retry.wire[1][1].result;
      assert.deepEqual(retry.observation, lookup.observation);
      assert.equal(retry.observation.window.operationKey, query.params.operationKey);
      assert.equal(retry.observation.exhausted, true);
      assert.ok(!('observation' in lookup.savedResult));
      assert.equal(lookup.savedResult._meta['ai.inite/paid-calls'].replayed, true);
      assert.doesNotMatch(result.stdout, /0x[a-f0-9]{130}/i);
    });
    await t.test(
      'wallet input comes from the host and quote, and its redacted output matches the paid request',
      () => {
        const { input, meta } = auth.wallet;
        assert.equal(auth.wire, undefined);
        assert.match(input.operationKey, /^call_[0-9a-f]{32}$/);
        assert.equal(input.operationKey, auth.operationKey);
        assert.equal(input.maxAmount, session.perCallLimit);
        assert.deepEqual(input.paymentRequired, response.result._meta[extension]);
        assert.deepEqual(meta[extension], tool.wire[0][1].params._meta[extension]);
        assert.deepEqual(meta['x402/payment'], tool.wire[0][1].params._meta['x402/payment']);
        const { signature, authorization } = meta['x402/payment'].payload;
        assert.equal(signature, '[redacted]');
        assert.equal(authorization.nonce, boundNonce(offer.hash, input.operationKey));
        assert.equal(authorization.value, offer.terms.amount);
        assert.equal(authorization.to.toLowerCase(), offer.terms.payee.toLowerCase());
        assert.equal(authorization.from, session.payer);
      },
    );
    await t.test('one signature covers the original fee and the harness tampers only with a copy', () => {
      assert.equal(auth.perCallLimit, '0.05');
      assert.equal(auth.max, '20000');
      assert.equal(auth.amount, auth.max);
      assert.equal(auth.nonce, refusal.nonce);
      assert.equal(auth.nonce, tool.nonce);
      assert.deepEqual(auth.counts, { signatures: 1, executions: 0, submissions: 0 });
      assert.deepEqual(refusal.counts, auth.counts);
      assert.equal(tool.counts.signatures, 1);
      const copy = structuredClone(refusal.wire[0][1].params);
      const payload = copy._meta['x402/payment'].payload;
      assert.equal(payload.signature, '[redacted]');
      payload.authorization.value = auth.amount;
      assert.deepEqual(copy, tool.wire[0][1].params);
      const signing = renderStep(auth, [5, timeline.length]);
      assert.match(signing, /Spending limit +0\.05 USDC/);
      assert.match(signing, /Signed original +0\.02 USDC/);
      assert.match(signing, /lower the amount on a copy/);
      const rejected = renderStep(refusal, [6, timeline.length]);
      assert.match(rejected, /Altered copy +0\.01 USDC/);
      assert.match(rejected, /REJECTED · amount mismatch/);
      assert.match(renderStep(tool, [7, timeline.length]), /ACCEPTED · one read-only lookup/);
    });
    await t.test('underpayment has no effect and one lookup costs 0.02 USDC', async () => {
      assert.equal(session.balance, '1000000');
      assert.equal(refusal.balance, session.balance);
      assert.match(refusal.reason, /10000.*20000/);
      assert.equal(refusal.counts.executions, 0);
      assert.equal(refusal.counts.submissions, 0);
      assert.equal(paid.balance, '980000');
      assert.equal(retry.balance, paid.balance);
      assert.equal(offer.resultType, 'complete');
      assert.equal(offer.tool, 'invoice_balance');
      assert.equal(tool.invoice.amountDue, '15.00');
      assert.equal(tool.amount, auth.amount);
      assert.equal(tool.resultHash, paid.resultHash);
      const execution = renderStep(tool, [7, timeline.length]);
      assert.match(execution, /0.02 USDC · signed lookup fee/);
      assert.match(execution, /15.00 USDC due/);
      assert.doesNotMatch(execution, /125.00|110.00|Pending/);
      assert.match(execution, /resultHash/);
      assert.equal(tool.transport, 'MCP over stdio');
      assert.equal(auth.agentRef, session.agentRef);
      assert.equal(auth.linked, false);
      assert.equal(paid.did, offer.did);
      const quote = renderStep(offer, [4, timeline.length]);
      assert.match(quote, /Paid MCP server → Host · signed offer/);
      assert.match(renderStep(discover, [2, timeline.length]), /INITE Billing gateway/);
      assert.match(quote, /INV-1042/);
      const authorization = renderStep(auth, [5, timeline.length]);
      assert.match(authorization, /INITE Billing wallet/);
      assert.match(authorization, /Local test agent/);
      assert.ok(authorization.includes(auth.agentRef));
    });
    await t.test('the signed result separates the unpaid invoice from the settled lookup fee', () => {
      const balance = { invoiceId: 'INV-1042', amountDue: '15.00', currency: 'USDC' };
      const lookup = tool.wire[2][1].result;
      assert.deepEqual(lookup.structuredContent, balance);
      assert.deepEqual(lookup.content, [{ type: 'text', text: 'Invoice INV-1042 · 15.00 USDC due' }]);
      for (const reply of [paid.wire[0][1], { result: retry.wire[1][1].result.savedResult }]) {
        assert.deepEqual(reply.result.structuredContent, balance);
        assert.equal(reply.result._meta['ai.inite/paid-calls'].charged.amount, '20000');
      }
    });
    await t.test('the original key, nonce, settlement and result survive repricing', async () => {
      assert.equal(offer.hash, auth.hash);
      assert.equal(auth.operationKey, retry.operationKey);
      assert.equal(auth.nonce, retry.nonce);
      assert.ok(!tool.metadata.includes('x402/payment'));
      assert.equal(tool.counts.submissions, 0);
      assert.deepEqual(retry.counts, { signatures: 1, executions: 1, submissions: 1 });
      assert.equal(price.current, '30000');
      assert.equal(retry.amount, '20000');
      assert.equal(retry.tx, paid.tx);
      assert.equal(retry.resultHash, paid.resultHash);
      assert.ok(retry.replayed);
    });
    await t.test(
      'key lookup completes before repricing, then an x402 retry returns the same evidence',
      () => {
        assert.deepEqual(
          steps.slice(7, 13).map(s => s.name),
          ['settle', 'recover', 'nonce', 'toolSwap', 'reprice', 'replayAfterReprice'],
        );
        assert.equal(retry.rpcId, paid.rpcId + 1);
        assert.ok(retry.rpcId < price.rpcId && price.rpcId < afterPrice.rpcId);
        assert.equal(afterPrice.newPrice, price.current);
        for (const replay of [retry, afterPrice]) {
          assert.equal(replay.previousId, tool.rpcId);
          assert.equal(replay.amount, paid.amount);
          assert.equal(replay.tx, paid.tx);
          assert.equal(replay.balance, paid.balance);
          assert.equal(replay.nonce, auth.nonce);
          assert.deepEqual(replay.counts, paid.counts);
          assert.equal(replay.replayed, true);
        }
        assert.deepEqual(retry.wire[1][1].result.savedResult, afterPrice.wire[1][1].result);
        assert.match(renderStep(price, [12, steps.length]), /HAS RECEIPT/);
        assert.match(renderStep(afterPrice, [13, steps.length]), /0\.03 USDC.*new purchases only/);
      },
    );
    await t.test('a settled reply is visible only to the observer until recovery', () => {
      assert.equal(paid.timeout, 'ETIMEDOUT');
      assert.match(paid.wire[0][0], /captured before delivery/);
      assert.match(renderStep(paid, [8, steps.length]), /DROPPED/);
      assert.match(renderStep(paid, [8, steps.length]), /No answer · no receipt/);
      assert.match(renderStep(retry, [9, steps.length]), /RECEIVED.*REPLAYED.*NO NEW RUN/);
    });
    await t.test('one seller endpoint, one authorization, one receipt before and after delivery', () => {
      const execution = renderStep(tool, [7, steps.length]);
      assert.doesNotMatch(execution, /paid call|SELLER GATEWAY|INVOICE MCP/i);
      assert.match(execution, /No transfer yet/);
      assert.match(execution, /Transfers sent +0/);
      assert.ok(execution.includes(auth.operationKey));
      assert.equal(tool.rpcId, paid.rpcId);
      const receipt = paid.wire[0][1].result._meta['ai.inite/paid-calls'].receipt.signature;
      const hash = createHash('sha256').update(receipt).digest('hex');
      for (const step of [paid, retry, afterPrice, steps.at(-1)]) {
        const screen = renderStep(step, [steps.indexOf(step) + 1, steps.length]);
        assert.equal(step.receiptHash, hash);
        assert.ok(screen.includes(short(hash)));
        assert.match(screen, /Transfers sent +1/);
      }
    });
    await t.test('playback separates transfer confirmation from the lost reply', () => {
      for (const step of steps.slice(0, 13)) {
        const phases = cues(step);
        assert.ok(phases.length, step.name);
        for (const [ms, text] of phases) {
          assert.ok(ms > 0 && ms <= 1500);
          assert.ok(text.length <= 73, text);
        }
      }
      assert.deepEqual(
        cues(paid).map(([, action]) => action),
        [
          'Server · submitting 0.02 USDC for request #' + paid.rpcId,
          'Waiting for simulated transfer confirmation',
          'Settled · saving the signed receipt and result',
          'Host · still waiting for reply #' + paid.rpcId,
        ],
      );
      assert.match(cues({ ...paid, fork: true })[1][1], /local Base fork/);
      assert.doesNotMatch(cues(retry).join(' '), /submitting|confirmation/);
      for (const step of steps.slice(13, -1)) assert.deepEqual(cues(step), []);
    });
    await t.test('a new purchase key fails nonce binding with the same signed payment', () => {
      const [sent, refused] = mismatch.wire.map(([, message]) => message);
      const params = structuredClone(tool.wire[0][1].params);
      const meta = params._meta;
      assert.equal(meta['ai.inite/paid-calls'].operationKey, mismatch.operationKey);
      assert.notEqual(mismatch.operationKey, mismatch.newKey);
      meta['ai.inite/paid-calls'].operationKey = mismatch.newKey;
      meta['x402/payment'].extensions['payment-identifier'].info.id = mismatch.newKey;
      assert.deepEqual(sent.params, params);
      assert.equal(mismatch.nonce, auth.nonce);
      assert.equal(mismatch.required, boundNonce(offer.hash, mismatch.newKey));
      assert.notEqual(mismatch.required, mismatch.nonce);
      assert.equal(refused.error.code, -32602);
      assert.equal(refused.error.data.reason, 'invalid_payment');
      assert.match(refused.error.data.detail, /nonce.*terms.*key/);
      assert.equal(mismatch.balance, retry.balance);
      assert.deepEqual(mismatch.counts, retry.counts);
      assert.doesNotMatch(JSON.stringify(mismatch), /0x[a-f0-9]{130}/i);
    });
    await t.test(
      'same price, different tool rejects the original payment before any second execution',
      () => {
        const [quoteRequest, quoteReply, attempted, denial] = swap.wire.map(([, message]) => message);
        assert.deepEqual(
          discover.tools.map(entry => entry.name),
          ['invoice_balance', 'invoice_status'],
        );
        assert.equal(quoteRequest.params.name, 'invoice_status');
        assert.equal(quoteReply.result.isError, true);
        assert.equal(selectOffer(quoteRequest, quoteReply).row.terms.amount, retry.amount);
        assert.equal(swap.alternateAmount, retry.amount);
        assert.equal(swap.tool, 'invoice_balance');
        assert.equal(swap.alternate, 'invoice_status');
        assert.notEqual(attempted.id, retry.rpcId);
        assert.deepEqual(attempted.params, { ...tool.wire[0][1].params, name: 'invoice_status' });
        assert.equal(swap.operationKey, retry.operationKey);
        assert.equal(swap.nonce, retry.nonce);
        assert.notEqual(swap.stored, swap.attempted);
        assert.equal(denial.error.code, -32602);
        assert.equal(denial.error.data.reason, 'invalid_payment');
        assert.match(denial.error.data.detail, /another call/);
        assert.ok(!('result' in denial));
        assert.deepEqual(swap.counts, retry.counts);
        assert.equal(swap.balance, retry.balance);
        assert.equal(afterPrice.receiptHash, retry.receiptHash);
      },
    );
    await t.test('six independent mutations are rejected before the original purchase summary', () => {
      const altered = steps.slice(13, -1);
      assert.deepEqual(
        altered.map(s => s.field),
        [
          'arguments.invoiceId',
          'terms.argumentsHash',
          'terms.payee',
          'terms.amount',
          'result.structuredContent.amountDue',
          'receipt.signature',
        ],
      );
      assert.deepEqual(
        altered.map(s => s.check),
        ['terms', 'terms', 'terms', 'terms', 'answer', 'receipt'],
      );
      assert.match(altered.at(-1).reason, /signature did not verify/);
      const effects = [
        'argumentsHash changed (invoiceId)  ·  termsHash same',
        'argumentsHash changed (invoiceId)  ·  termsHash changed (argumentsHash)',
        'argumentsHash same  ·  termsHash changed (payee)',
        'argumentsHash same  ·  termsHash changed (amount)',
        'argumentsHash same  ·  termsHash same',
        'argumentsHash same  ·  termsHash same',
      ];
      for (const [index, step] of altered.entries()) {
        assert.notEqual(step.before, step.after);
        assert.equal(step.tx, paid.tx);
        assert.notEqual(step.expected, step.actual);
        const diff = renderStep(step, [steps.indexOf(step) + 1, steps.length]);
        assert.match(diff, /Buyer checks the copy · verify\/paid-call.mjs/);
        assert.match(diff, /✓ PASS/);
        assert.match(diff, /✕ FAIL/);
        assert.match(diff, /REJECTED/);
        assert.ok(diff.includes(step.metric));
        assert.ok(diff.includes(effects[index]), step.name);
        const paint = (_, text) => text;
        const edit = comparison(step, { paint, stage: 1 }).join('\n');
        const audit = comparison(step, { paint, stage: 2 }).join('\n');
        assert.ok(edit.includes(step.field));
        assert.doesNotMatch(edit, /FAIL|REJECTED/);
        assert.ok(audit.startsWith(edit));
        assert.match(audit, /✕ FAIL/);
        assert.doesNotMatch(audit, /REJECTED/);
        assert.equal(step.checks.length, 7);
        for (const row of step.comparisons) {
          const digest = createHash('sha256').update(row.input).digest('hex');
          assert.equal(row.actual, (row.metric === 'argumentsHash' ? 'sha256:' : '') + digest);
          assert.equal(row.ok, row.expected === row.actual);
          const originalDigest = createHash('sha256').update(row.originalInput).digest('hex');
          assert.equal(row.originalHash, (row.metric === 'argumentsHash' ? 'sha256:' : '') + originalDigest);
        }
        assert.deepEqual(
          step.comparisons.filter(row => !row.ok).map(row => row.metric),
          step.name === 'signature' ? [] : [step.metric],
        );
        assert.match(diff, /6 other checks passed/);
        assert.equal(step.passed.length, 6);
        assert.ok(!step.passed.includes(step.check));
      }
      assert.match(
        renderStep(altered[0], [14, steps.length]),
        /FAIL +"sha256:" \+ SHA-256.*≠ terms.argumentsHash/,
      );
      const fixed = renderStep(altered[1], [15, steps.length]);
      assert.match(fixed, /PASS +"sha256:" \+ SHA-256.*= terms.argumentsHash/);
      assert.match(fixed, /FAIL +SHA-256.*≠ signed offer.termsHash/);
      assert.equal(altered[0].expected, offer.terms.argumentsHash);
      assert.equal(altered[1].trialInvoiceId, altered[0].after);
      assert.equal(altered[1].after, altered[0].actual);
      assert.equal(altered[2].after.toLowerCase(), session.payer.toLowerCase());
      assert.equal(altered[3].after, price.current);
      for (const step of altered.slice(1, 4)) assert.equal(step.expected, offer.hash);
      assert.equal(altered[4].expected, tool.resultHash);
      assert.equal(altered[5].actual, 'INVALID');
      const final = steps.at(-1);
      assert.equal(final.name, 'verify');
      assert.equal(final.tool, offer.tool);
      assert.equal(final.tx, paid.tx);
      assert.equal(final.resultHash, tool.resultHash);
      const original = retry.wire[1][1].result.savedResult;
      const changed = structuredClone(tool.wire[2][1].result);
      assert.deepEqual(JSON.parse(final.hashInput), changed);
      assert.equal(original._meta['io.github.kingyewchoo/call-outcome'], undefined);
      changed._meta['io.github.kingyewchoo/call-outcome'] = { outcome: 'occurred' };
      assert.equal(createHash('sha256').update(canonical(changed)).digest('hex'), final.misplacedHash);
      assert.notEqual(final.misplacedHash, final.resultHash);
      assert.match(renderStep(final, [20, 20]), /Keep in _meta/);
      assert.equal(final.output, retry.output);
      assert.equal(final.checks.length, 7);
      assert.equal(final.chainVerified, false);
      assert.doesNotMatch(result.stdout, /Lisbon|forecast|Base mainnet snapshot/);
    });
    await t.test('all screens fit an 80 by 24 terminal', async () => {
      for (const [i, step] of steps.entries()) {
        const screen = renderStep(step, [i + 1, steps.length]);
        for (const label of ['Who', 'What', 'Why', 'Check'])
          assert.ok(screen.includes('  ' + label + '  '), step.name);
        assert.doesNotMatch(screen, /billing\.example|billing\.test|93\.184\.216\.34/);
        const lines = screen.split('\n');
        assert.ok(lines.length <= 20, step.name);
        for (const line of lines) assert.ok(line.length <= 79, line);
      }
    });
    await t.test('call slides fit one frame and preserve the evidence across recovery', async () => {
      let runs = 0;
      const app = createSession({
        run: async () => {
          runs++;
          return { steps };
        },
      });
      const state = { app, transcript: new Transcript(), editor: new Editor(), matches: [], choice: 0 };
      const layout = terminalView({ color: true });
      await app.execute('/demo');
      for (const [i, step] of steps.entries()) {
        await app.execute('/step ' + (i + 1));
        for (const [cols, rows] of [
          [68, 17],
          [69, 21],
          [80, 24],
          [120, 30],
          [160, 44],
        ]) {
          const frame = layout(state, [cols, rows]);
          assert.equal(frame.lines.length, rows);
          assert.equal(frame.slide, true);
          if (step.wire || step.wallet) {
            assert.ok(frame.links.some(l => l[3] === 'packet:default'));
            for (const [y, start, end, link] of frame.links) {
              assert.equal(commandAt(frame.links, [start, y]), link);
              assert.ok(
                plain(frame.lines[y])
                  .slice(start, end)
                  .includes(link === 'packet:default' ? 'JSON' : '▸'),
              );
            }
          } else assert.deepEqual(frame.links, []);
          const text = plain(frame.current);
          assert.match(text, /LOCAL SIMULATION/);
          assert.match(text, /Problem  .*\?/);
          assert.match(text, /Solution  /);
          assert.doesNotMatch(text, /prepaid|credits/i);
          assert.doesNotMatch(text, /Details|Who    |MCP JSON|PgDn|0x[a-f0-9]{130}/i);
          assert.ok(
            frame.lines.every(l => plain(l).length < cols),
            step.name,
          );
          const exchanges = frame.lines.filter(l => /[│▸] [^ ]/.test(plain(l)));
          assert.ok(exchanges.length >= 3 && exchanges.length <= 5, step.name);
          assert.ok(frame.lines.filter(l => plain(l).trim()).length <= 16, step.name);
          if (step.counts) {
            assert.ok(text.includes('Tool runs  ' + step.counts.executions));
            assert.ok(text.includes('Transfers sent  ' + step.counts.submissions));
          } else {
            assert.match(text, /REJECTED/);
            assert.ok(text.includes(step.metric));
          }
        }
      }
      const screen = () => plain(layout(state, [80, 24]).current);
      await app.execute('/step 3');
      assert.match(screen(), /terms\[0\].*x402.*0.02 USDC/);
      const viewer = new MessageViewer(app.slide);
      const json = () => plain(layout({ ...state, viewer }, [80, 24]).current);
      assert.match(json(), /"method": "tools\/call"/);
      viewer.key('right');
      assert.match(json(), /Reply #3/);
      viewer.key('end');
      assert.match(json(), /"termsHash"/);
      viewer.key('left');
      assert.match(json(), /"invoiceId": "INV-1042"/);
      await app.execute('/step 4');
      assert.ok(screen().includes('result._meta["ai.inite/paid-calls"].terms[0].terms'));
      assert.ok(screen().includes('H(' + JSON.stringify(offer.args) + ')'));
      assert.ok(screen().includes('H(body + termsId) = ' + offer.hash.slice(0, 8)));
      assert.match(screen(), /tool .* argumentsHash .* amount .* currency .* payee/);
      assert.ok(screen().includes(offer.terms.termsId));
      const quoteViewer = new MessageViewer(app.slide);
      const quoteScreen = () => plain(layout({ ...state, viewer: quoteViewer }, [80, 24]).current);
      assert.ok(quoteScreen().includes(offer.terms.termsId));
      quoteViewer.key('home');
      assert.match(quoteScreen(), /"jsonrpc": "2.0"/);
      quoteViewer.key('tab');
      assert.match(quoteScreen(), /"structuredContent"/);
      const reversed = structuredClone(offer);
      reversed.wire[1][1].result._meta[extension].terms.unshift({ method: 'other' });
      const reordered = createSession({ run: async () => ({ steps: [reversed] }) });
      await reordered.execute('/demo');
      const frame = layout({ ...state, app: reordered }, [80, 24]);
      assert.ok(plain(frame.current).includes('terms[1].terms'));
      await app.execute('/step 5');
      assert.match(screen(), /ai\.inite\/paid-calls\.operationKey/);
      assert.match(screen(), /payment-identifier\.info\.id/);
      assert.match(screen(), /call_ \+ 16 random bytes in hex/);
      assert.match(screen(), /Seller quote.*reply #3/);
      assert.match(screen(), /0.02 USDC ≤ 0.05 USDC limit from step 1/);
      assert.ok(screen().includes('Nonce ' + auth.nonce.slice(2, 10)));
      assert.match(screen(), /params\._meta ready.*no transfer/);
      const signing = new MessageViewer(app.slide);
      const page = () => plain(layout({ ...state, viewer: signing }, [80, 24]).current);
      assert.match(page(), /Local wallet.*Wallet input/);
      assert.match(page(), /"maxAmount": "0.05"/);
      assert.doesNotMatch(page(), /JSON-RPC|#undefined/);
      signing.key('right');
      assert.ok(
        page()
          .replace(/\n  /g, '')
          .includes(canonical({ operationKey: auth.operationKey, termsHash: offer.hash })),
      );
      signing.key('right');
      assert.match(page(), /"value": "20000"/);
      signing.key('right');
      assert.equal(page().split(auth.operationKey).length - 1, 2);
      signing.key('home');
      assert.match(page(), /"x402\/payment"/);
      await app.execute('/step 8');
      for (const stage of [1, 2]) {
        const cue = { stage, marker: '◇', action: 'Waiting' };
        const waiting = plain(layout({ ...state, cue, busy: true }, [80, 24]).current);
        assert.doesNotMatch(waiting, /ETIMEDOUT|REPLY LOST/);
        assert.equal(waiting.includes('collected'), stage === 2);
      }
      assert.match(screen(), /ETIMEDOUT.*✕.*0.02 USDC collected/);
      for (const n of [8, 9, 13]) {
        await app.execute('/step ' + n);
        assert.ok(screen().includes(paid.receiptHash.slice(0, 8)));
        assert.ok(screen().includes(paid.operationKey.slice(5, 13)));
        assert.match(screen(), /Tool runs  1.*Transfers sent  1/);
      }
      await app.execute('/recovery');
      const recovered = screen();
      assert.match(recovered, /No payment sent/);
      assert.match(recovered, /RECOVERED/);
      await app.execute('/trace');
      assert.match(screen(), /replayed = true/);
      await app.execute('/trace');
      assert.equal(screen(), recovered);
      state.editor.reset('/step 10');
      assert.ok(!layout(state, [80, 24]).slide);
      state.editor.clear();
      assert.equal(screen(), recovered);
      assert.equal(runs, 1);
    });
    await t.test('the responsive outline jumps to recorded steps and survives resize', async () => {
      let runs = 0;
      const app = createSession({
        color: true,
        run: async () => {
          runs++;
          return { steps };
        },
      });
      const state = { app, transcript: new Transcript(), editor: new Editor(), matches: [], choice: 0 };
      const layout = terminalView({ color: true });
      await app.execute('/demo');
      await app.execute('/trace');
      for (const [cols, rows] of [
        [80, 24],
        [108, 24],
        [112, 26],
        [120, 28],
        [132, 32],
        [165, 44],
      ]) {
        for (const [i, step] of steps.entries()) {
          await app.execute('/step ' + (i + 1));
          const frame = layout(state, [cols, rows]);
          const text = frame.lines.map(plain);
          assert.equal(text.length, rows);
          assert.ok(
            text.every(line => line.length < cols),
            step.name,
          );
          assert.ok(
            text.some(line => line.includes('  Check  ')),
            cols + ' ' + step.name,
          );
          const links = frame.links.filter(link => link[3].startsWith('/step '));
          assert.equal(links.length, cols >= 108 ? steps.length : 0, cols + ' ' + step.name);
          if (links.length) {
            const [y, left, right, command] = links[i];
            assert.ok(text[y].slice(left, right).startsWith('› '));
            assert.equal(commandAt(frame.links, [left + 4, y]), command);
            assert.equal(command, '/step ' + (i + 1));
          }
        }
      }
      const wide = layout(state, [128, 30]);
      const [y, x] = wide.links.find(link => link[3] === '/step 8');
      await app.execute(commandAt(wide.links, [x + 3, y]));
      assert.match(plain(layout(state, [80, 24]).current), /ETIMEDOUT/);
      assert.equal(runs, 1);
    });
    await t.test('every step has a Russian walkthrough and live details without buying twice', async () => {
      let runs = 0;
      const app = createSession({
        run: async () => {
          runs++;
          return { steps };
        },
      });
      await app.execute('/demo');
      for (const [i, step] of steps.entries()) {
        await app.execute('/step ' + (i + 1));
        const original = app.screen(79);
        await app.execute('/ru');
        const lines = app.screen(79).split('\n');
        assert.ok(lines[0].startsWith('  Шаг ' + (i + 1) + '.'), step.name);
        assert.ok(lines.length <= 20 && lines.every(line => line.length <= 79), step.name);
        await app.execute('/back');
        await app.execute('/inspect');
        const details = app.screen(79);
        assert.match(details, /Reading this exchange/);
        if (step.comparisons) {
          assert.match(details, /Seven checks on the edited copy/);
          assert.ok(details.includes('FAIL  ' + step.check));
          for (const row of step.comparisons) {
            for (const value of [row.expected, row.actual, row.input, row.originalInput])
              assert.ok(details.includes(value));
          }
          assert.doesNotMatch(details, /0x[a-f0-9]{130}/i);
        }
        await app.execute('/back');
        assert.equal(app.screen(79), original);
      }
      assert.equal(runs, 1);
    });
    await t.test('MCP inspection opens each exchange and preserves the selected step', async () => {
      const app = createSession({ run: async () => ({ steps }) });
      await app.execute('/demo');
      await app.execute('/step 7');
      const selected = app.screen(79);
      for (const [command, expected] of [
        ['/mcp 2', '"method": "server/discover"'],
        ['/mcp 3', '"method": "tools/call"'],
        ['/mcp 4', '"reason": "payment_required"'],
        ['/mcp 6', '"value": "10000"'],
        ['/mcp 7', '"value": "20000"'],
        ['/mcp 9', '"replayed": true'],
        ['/mcp 10', '"reason": "invalid_payment"'],
        ['/mcp 11', 'this operationKey was used for another call'],
        ['/mcp 12', '"reason": "payment_required"'],
        ['/mcp 13', '"replayed": true'],
      ]) {
        await app.execute(command);
        const screen = app.screen(79);
        assert.ok(screen.includes(expected), command);
        assert.doesNotMatch(screen, /0x[a-f0-9]{130}/i);
        await app.execute('/back');
        assert.equal(app.screen(79), selected);
      }
    });
    await t.test('the exported receipt verifies independently', async () => {
      const bundle = JSON.parse(readFileSync(saved, 'utf8'));
      assert.equal(bundle.result._meta['ai.inite/paid-calls'].replayed, true);
      const proof = await verify(bundle);
      assert.ok(proof.ok);
      assert.equal(proof.checks.filter(c => c.ok).length, 7);
      assert.equal(proof.receipt.transaction, retry.tx);
      assert.equal(bundle.result.resultType, 'complete');
      assert.equal(bundle.result._meta['io.modelcontextprotocol/serverInfo'].name, 'invoice-ledger');
      for (const edit of [
        answer => delete answer.resultType,
        answer => delete answer._meta['io.modelcontextprotocol/serverInfo'],
      ]) {
        const changed = structuredClone(bundle);
        edit(changed.result);
        assert.equal((await verify(changed)).ok, false);
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('console isolates two purchases and keeps Base checks independent', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'paid-console-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = [
    '/demo',
    '/step 9',
    '/save first.json',
    '/check',
    '/demo',
    '/step 9',
    '/save second.json',
    '/exit',
  ];
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('console.mjs', import.meta.url))], {
    input: script.join('\n') + '\n',
    cwd: dir,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env, npm_config_offline: 'true' },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.match(/replayed = true/g)?.length, 2);
  assert.equal(result.stdout.match(/BASE MAINNET/g)?.length, 1);
  assert.ok(!result.stdout.includes('\x1b['));
  const proofs = [];
  for (const name of ['first.json', 'second.json']) {
    const saved = readFileSync(join(dir, name), 'utf8');
    assert.ok(!saved.includes('"x402/payment"'));
    const proof = await verify(JSON.parse(saved));
    assert.ok(proof.ok);
    proofs.push(proof.receipt);
  }
  assert.notEqual(proofs[0].nonce, proofs[1].nonce);
  assert.notEqual(proofs[0].payer, proofs[1].payer);
  assert.notEqual(proofs[0].transaction, proofs[1].transaction);
  assert.equal(proofs[0].resultHash, proofs[1].resultHash);
});
