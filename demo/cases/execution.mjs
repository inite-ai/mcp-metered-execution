import assert from 'node:assert/strict';
import { declared, paid, discover, serverKey } from '../protocol.mjs';
import { finish, prepare, proof, recovered, lookup, unknown, statement } from './evidence.mjs';
import { loseReply } from '../delivery.mjs';

function revertNext(rig) {
  const wait = rig.chain.waitForTransactionReceipt;
  rig.chain.waitForTransactionReceipt = async input => ({ ...(await wait(input)), status: 'reverted' });
}

// Observer reads the disposable ledger directly, outside the paid route.
// The allocator creates consecutive IDs. A second run would add INV-1045.
async function checkDrafts(rig) {
  const inspect = invoiceId =>
    rig.ledger.forward(
      rig.rpc('tools/call', {
        name: 'invoice_status',
        arguments: { invoiceId },
        _meta: declared,
      }),
    );
  const first = await inspect('INV-1044');
  const second = await inspect('INV-1045');
  assert.deepEqual(first.result.structuredContent, { invoiceId: 'INV-1044', status: 'open' });
  assert.match(second.error.message, /Unknown invoice/);
}

function writeCase(fault) {
  return async rig => {
    const catalog = await discover(rig);
    assert.ok(catalog.tools.some(row => row.name === 'create_invoice'));
    const p = await prepare(rig, 'create_invoice');
    const request = () => rig.request(p.meta, 'create_invoice');
    if (fault === 'upstream') {
      const forward = rig.transport.postToPinnedAddress;
      rig.transport.postToPinnedAddress = async packet => {
        await forward(packet);
        throw Error('Simulated disconnect after the draft was created');
      };
    }
    if (fault === 'revert') revertNext(rig);
    const first =
      fault === 'delivery'
        ? (await loseReply({ request, dispatch: rig.dispatch }, p.meta)).first
        : await rig.send(request());
    const answer = await lookup(rig, p.operationKey);
    const settled = fault === 'delivery';
    if (settled) {
      // Only the observer saw the original response. The host resumes by key.
      await proof(rig, p, first);
      recovered(first, answer);
      assert.equal(answer.savedResult.structuredContent.invoiceId, 'INV-1044');
      const replay = await rig.dispatch(request());
      assert.equal(statement(replay).receipt.signature, answer.receipt);
      assert.equal(statement(replay).replayed, true);
      assert.equal(replay.result.structuredContent.invoiceId, 'INV-1044');
    } else {
      unknown(answer);
      if (fault === 'upstream') assert.equal(first.error.code, -32603);
      else assert.equal(first.result._meta['x402/payment-response'].errorReason, 'settlement_reverted');
      assert.doesNotMatch(JSON.stringify(first), /INV-1044/);
    }
    await checkDrafts(rig);
    const channel =
      fault === 'upstream'
        ? 'Tool → server · disconnected after write'
        : settled
          ? 'Server → agent · dropped after settlement'
          : 'Chain · transfer reverted after write';
    return finish(rig, [1, 1, fault === 'upstream' ? 0 : 1, settled ? 1 : 0], {
      observed: settled
        ? 'One draft, one fee, same answer on lookup and retry.'
        : 'Draft exists. No confirmed charge. Agent lacks an answer.',
      facts: [
        ['Agent', 'create_invoice · template INV-1042'],
        ['Failure', channel],
        ['Agent lookup', answer.outcome + (settled ? ' · INV-1044' : '')],
        ['Ledger audit', 'INV-1044 exists · INV-1045 absent'],
      ],
      ...(settled ? {} : { limitation: 'No charge does not mean no business effect.' }),
      action: settled
        ? 'Use the recovered draft. Do not create another.'
        : 'Reconcile with the ledger before any new write.',
    });
  };
}

// Inject a transport result at the upstream boundary. The seller's handling,
// charging policy and signed statement are the actual Billing implementation.
function toolResponse(mode) {
  return async rig => {
    const list = await discover(rig);
    const entry = list.tools.find(t => t.name === rig.tool);
    assert.equal(entry.chargesErrors, true);
    const p = await prepare(rig);
    const forward = rig.transport.postToPinnedAddress;
    rig.transport.postToPinnedAddress = async packet => {
      const response = await forward(packet);
      const body = JSON.parse(response.body);
      if (mode === 'isError')
        body.result = {
          resultType: 'complete',
          isError: true,
          content: [{ type: 'text', text: 'No invoice data' }],
        };
      if (mode === 'input_required') body.result = { resultType: 'input_required', inputRequests: {} };
      if (mode === 'protocol') {
        delete body.result;
        body.error = { code: -32603, message: 'Ledger unavailable' };
      }
      return { ...response, body: JSON.stringify(body) };
    };
    const first = await rig.send(rig.request(p.meta));
    const charged = mode === 'isError';
    if (charged) {
      assert.equal(first.result.isError, true);
      assert.equal(first.result.content[0].text, 'No invoice data');
      await proof(rig, p, first);
      recovered(first, await lookup(rig, p.operationKey));
    } else {
      if (mode === 'protocol') assert.equal(first.error.code, -32603);
      else assert.equal(first.result.resultType, 'input_required');
      assert.ok(!first.result?._meta?.[paid]);
      unknown(await lookup(rig, p.operationKey));
    }
    return finish(rig, [1, 1, charged ? 1 : 0, charged ? 1 : 0], {
      observed: charged
        ? 'Completed tool error charged under the listed policy.'
        : 'No completed result. No transfer or paid receipt.',
      facts: [
        ['Catalogue', 'chargesErrors = true'],
        ['Injected reply', mode === 'protocol' ? 'JSON-RPC error -32603' : mode],
        ['Settlement', charged ? 'Confirmed · receipt verified' : 'None'],
      ],
      action: charged
        ? 'Explain the billed error. Do not auto-repurchase.'
        : mode === 'protocol'
          ? 'Reconcile any tool effects before retrying.'
          : 'Collect the requested input before continuing.',
    });
  };
}

async function immediateRevert(rig) {
  const p = await prepare(rig);
  revertNext(rig);
  const first = await rig.call(p.meta);
  assert.equal(first.result.isError, true);
  assert.equal(first.result._meta['x402/payment-response'].errorReason, 'settlement_reverted');
  assert.ok(!first.result._meta[paid]?.receipt);
  assert.doesNotMatch(JSON.stringify(first), /amountDue/);
  unknown(await lookup(rig, p.operationKey));
  return finish(rig, [1, 1, 1, 0], {
    observed: 'Tool ran. Seller withheld the result after a revert.',
    facts: [
      ['Ledger', 'Answered the read-only lookup.'],
      ['Local chain', 'One submission · zero confirmed transfers'],
      ['Agent', 'settlement_reverted · no paid receipt'],
    ],
    action: 'Treat settlement as failed. Check execution separately.',
  });
}

async function retired(rig) {
  const p = await prepare(rig);
  const first = await rig.call(p.meta);
  await proof(rig, p, first);
  await rig.ledger.close();
  let attempts = 0;
  rig.transport.postToPinnedAddress = async () => {
    attempts++;
    throw Error('Ledger offline');
  };
  recovered(first, await lookup(rig, p.operationKey));
  const retry = await rig.call(p.meta);
  assert.equal(statement(retry).receipt.signature, statement(first).receipt.signature);
  assert.equal(attempts, 0);
  return finish(rig, [1, 1, 1, 1], {
    observed: 'Gateway returned the receipt with the tool offline.',
    facts: [
      ['Upstream', 'Invoice process stopped after the purchase.'],
      ['Lookup + retry', 'Zero additional upstream requests.'],
    ],
    action: 'Use the retained answer from the original seller.',
  });
}

async function pauseStore(rig) {
  const p = await prepare(rig);
  const store = rig.store.mcpKeptAnswer;
  const save = store.upsert;
  let observed = false;
  store.upsert = async args => {
    assert.equal((await rig.confirmed()).length, 1);
    unknown(await lookup(rig, p.operationKey));
    observed = true;
    return save(args);
  };
  const first = await rig.call(p.meta);
  assert.ok(observed, 'Did not observe the interval before storage');
  recovered(first, await lookup(rig, p.operationKey));
  return finish(rig, [1, 1, 1, 1], {
    observed: 'Mined before storage. Lookup changed after the save.',
    facts: [
      ['After mining', 'get-outcome → unknown'],
      ['After save', 'get-outcome → occurred · answer available'],
    ],
    limitation: 'Settlement and answer storage finish separately.',
    action: 'Wait and look up the same key. Never infer non-delivery.',
  });
}

async function unavailableAfterPayment(rig) {
  const p = await prepare(rig);
  const first = await rig.call(p.meta);
  await proof(rig, p, first);
  rig.server.x402CreditPrice = null;
  const next = await rig.call();
  assert.equal(next.result._meta[paid].reason, 'unsupported_method');
  recovered(first, await lookup(rig, p.operationKey));
  return finish(rig, [1, 1, 1, 1], {
    observed: 'The tariff was removed. The old purchase remains.',
    facts: [
      ['New quote', 'unsupported_method · x402 unavailable'],
      ['Original key', 'get-outcome → occurred · same signed receipt'],
    ],
    action: 'Look up the old key independently of current prices.',
  });
}

async function versionChange(rig) {
  const p = await prepare(rig);
  const first = await rig.call(p.meta);
  await proof(rig, p, first);
  const original = first.result._meta[serverKey].version;
  const { openLedger } = await import('../invoice-client.mjs');
  const next = await openLedger({ upgraded: true });
  try {
    rig.ledger.forward = next.forward;
    const probe = await next.forward(rig.request());
    const current = probe.result._meta[serverKey].version;
    assert.notEqual(original, current);
    const answer = await lookup(rig, p.operationKey);
    recovered(first, answer);
    assert.equal(answer.savedResult._meta[serverKey].version, original);
    const repeat = await rig.call(p.meta);
    assert.equal(repeat.result._meta[serverKey].version, original);
    assert.equal(statement(repeat).receipt.signature, answer.receipt);
    return finish(rig, [1, 1, 1, 1], {
      observed: 'The result kept the original server version.',
      facts: [
        ['Original version', original],
        ['Observer probe', current + ' · new stdio process'],
        ['Lookup + retry', original + ' · original signed answer'],
      ],
      action: 'Verify the saved answer with its original metadata.',
    });
  } finally {
    await next.close();
  }
}

async function partial(rig) {
  // Inject a failed second business step after a real draft write.
  const p = await prepare(rig, 'create_invoice');
  const forward = rig.transport.postToPinnedAddress;
  rig.transport.postToPinnedAddress = async packet => {
    const response = await forward(packet);
    const body = JSON.parse(response.body);
    assert.equal(body.result.structuredContent.invoiceId, 'INV-1044');
    body.result.isError = true;
    body.result.structuredContent.delivery = 'failed';
    body.result.content[0].text += ' · delivery failed (simulation)';
    return { ...response, body: JSON.stringify(body) };
  };
  const first = await rig.dispatch(rig.request(p.meta, 'create_invoice'));
  assert.equal(first.result.isError, true);
  await proof(rig, p, first);
  const answer = await lookup(rig, p.operationKey);
  recovered(first, answer);
  assert.equal(answer.savedResult.structuredContent.delivery, 'failed');
  await checkDrafts(rig);
  return finish(rig, [1, 1, 1, 1], {
    observed: 'Draft saved. Simulated delivery failed. Fee settled.',
    facts: [
      ['Step one', 'Created INV-1044 in the local ledger.'],
      ['Step two', 'Delivery failure injected · isError = true'],
      ['MCP server', 'chargesErrors = true · receipt verified'],
    ],
    limitation: 'Tool errors may include completed business actions.',
    action: 'Resume the failed step only. Keep the existing draft.',
  });
}

/** @type {import('./evidence.mjs').Scenario[]} */
export const execution = [
  {
    name: 'Lost draft response',
    expected: 'Recovery must not create a second invoice.',
    run: writeCase('delivery'),
    options: { drafts: true },
  },
  {
    name: 'Billable tool error',
    expected: 'Apply the advertised chargesErrors policy.',
    run: toolResponse('isError'),
  },
  {
    name: 'JSON-RPC error',
    expected: 'A protocol failure has no paid result.',
    run: toolResponse('protocol'),
  },
  {
    name: 'Intermediate input request',
    expected: 'A request for input does not settle the call.',
    run: toolResponse('input_required'),
  },
  {
    name: 'Draft reply lost upstream',
    expected: 'A write may survive a tool transport failure.',
    run: writeCase('upstream'),
    options: { drafts: true },
  },
  { name: 'Immediate revert', expected: 'Withhold the answer if settlement reverts.', run: immediateRevert },
  { name: 'Upstream offline', expected: 'An old purchase needs no live invoice server.', run: retired },
  {
    name: 'Revert after draft creation',
    expected: 'A failed transfer cannot undo a tool write.',
    run: writeCase('revert'),
    options: { drafts: true },
  },
  {
    name: 'Between mining and storage',
    expected: 'Check the lookup before and after storage.',
    run: pauseStore,
  },
  {
    name: 'Tariff removed after payment',
    expected: 'Recovery survives a withdrawn payment offer.',
    run: unavailableAfterPayment,
  },
  { name: 'Tool version changed', expected: 'Keep original serverInfo across upgrades.', run: versionChange },
  {
    name: 'Partial business result',
    expected: 'A completed tool error may include a write.',
    run: partial,
    options: { drafts: true },
  },
];
